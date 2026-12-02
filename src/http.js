'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const { resolveUrl } = require('./utils');

class RequestError extends Error {
    constructor(message, { statusCode = null, retryable = false, cause } = {}) {
        super(message, { cause });
        this.statusCode = statusCode;
        this.retryable = retryable;
    }
}

/** Parse Retry-After seconds or an HTTP date into milliseconds. */
function retryAfterMs(header, now = Date.now()) {
    if (!header) return null;
    const value = header.trim();
    if (/^\d+$/.test(value)) return Math.min(Number(value) * 1000, Number.MAX_SAFE_INTEGER - now);
    const date = /^[A-Za-z]/.test(value) ? Date.parse(value) : NaN;
    return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

/** Create a shared HTML client with one request-start queue per scrape. */
function createHttpClient({
    delay, timeout, retries, logger, backoffBase = 1000, fetchImpl = fetch,
}) {
    let nextStart = 0;
    let cooldownUntil = 0;
    let queue = Promise.resolve();
    let accessDenied;

    function waitForTurn(signal) {
        const turn = queue.then(async () => {
            for (;;) {
                signal?.throwIfAborted();
                if (accessDenied) throw accessDenied;
                const remaining = Math.max(nextStart, cooldownUntil) - Date.now();
                if (remaining <= 0) {
                    nextStart = Date.now() + delay;
                    return;
                }
                try {
                    await sleep(Math.min(remaining, 0x7fffffff), undefined, { signal });
                } catch (error) {
                    signal?.throwIfAborted();
                    throw error;
                }
            }
        });
        queue = turn.catch(() => {});
        return turn;
    }

    async function request(initial, signal, admission, backoff) {
        let url = initial;
        for (let redirects = 0; redirects <= 5; redirects++) {
            await waitForTurn(admission);
            admission?.throwIfAborted();
            if (accessDenied) throw accessDenied;
            const deadline = AbortSignal.timeout(timeout);
            const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
            try {
                const response = await fetchImpl(url, {
                    redirect: 'manual',
                    headers: { Accept: 'text/html', 'User-Agent': 'FiveMModelScraper/1.0' },
                    signal: requestSignal,
                });
                if (response.status === 429) {
                    const wait = retryAfterMs(response.headers.get('retry-after')) ?? backoff;
                    cooldownUntil = Math.max(cooldownUntil, Date.now() + wait);
                }
                if (response.status === 403) {
                    accessDenied = new RequestError('HTTP 403: access denied by ' + url.origin, { statusCode: 403 });
                }
                if ([301, 302, 303, 307, 308].includes(response.status)) {
                    await response.body?.cancel();
                    const location = response.headers.get('location');
                    const target = location && resolveUrl(location, url);
                    if (!target || target.origin !== initial.origin) {
                        throw new RequestError('Unsupported redirect from ' + url.href);
                    }
                    url = target;
                    continue;
                }
                if (!response.ok) {
                    await response.body?.cancel();
                    if (response.status === 403) throw accessDenied;
                    const retryable = [408, 429].includes(response.status) || response.status >= 500;
                    throw new RequestError('HTTP ' + response.status, { statusCode: response.status, retryable });
                }
                const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
                if (!['text/html', 'application/xhtml+xml'].includes(mime)) {
                    await response.body?.cancel();
                    throw new RequestError('Unexpected Content-Type: ' + (mime || '(missing)'));
                }
                return await response.text();
            } catch (error) {
                signal?.throwIfAborted();
                if (error instanceof RequestError) throw error;
                if (deadline.aborted) {
                    throw new RequestError('Request timeout', { retryable: true, cause: error });
                }
                if (!(error instanceof TypeError)) throw error;
                const reason = error.cause?.code ?? error.cause?.message;
                throw new RequestError('Network error' + (reason ? ': ' + reason : ''), { retryable: true, cause: error });
            }
        }
        throw new RequestError('Too many redirects: ' + initial.href);
    }

    return {
        get blocked() { return accessDenied; },
        /** Fetch HTML, counting retries after the initial attempt. */
        async fetchHtml(url, { signal, queueSignal } = {}) {
            const initial = resolveUrl(url);
            if (!initial) throw new RequestError('Invalid request URL: ' + url);
            const admission = signal && queueSignal ? AbortSignal.any([signal, queueSignal]) : signal ?? queueSignal;
            for (let attempt = 1; ; attempt++) {
                const exponential = Math.min(30000, backoffBase * 2 ** Math.min(attempt - 1, 30));
                const backoff = Math.ceil(exponential * (1 + Math.random() * 0.25));
                try {
                    return { html: await request(initial, signal, admission, backoff), attempts: attempt };
                } catch (error) {
                    signal?.throwIfAborted();
                    if (!(error instanceof RequestError)) throw error;
                    // The shared 403 error may be observed by several workers.
                    const failure = new RequestError(error.message, error);
                    failure.attempts = attempt;
                    if (!error.retryable || attempt > retries) throw failure;
                    logger?.debug('Retry ' + attempt + '/' + retries + ' ' + url + ' (' + error.message + ')');
                    try {
                        await sleep(backoff, undefined, { signal: admission });
                    } catch (sleepError) {
                        admission?.throwIfAborted();
                        throw sleepError;
                    }
                }
            }
        },
    };
}

module.exports = { createHttpClient, retryAfterMs };
