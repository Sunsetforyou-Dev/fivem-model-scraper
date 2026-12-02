'use strict';

const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { test } = require('node:test');
const defaults = require('../config/defaults');
const { runWorkers } = require('../src/worker');
const { createHttpClient, retryAfterMs } = require('../src/http');
const { scrape } = require('../src/scraper');
const { createLogger } = require('../src/logger');

async function mockServer(t, handler) {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    return 'http://127.0.0.1:' + server.address().port;
}

function respond(response, status = 200, text = '<html></html>', headers = {}) {
    response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
    response.end(text);
}

function client(options = {}) {
    return createHttpClient({ delay: 0, timeout: 3000, retries: 1, backoffBase: 5, ...options });
}

test('limits concurrency and records successes and failures', async () => {
    let active = 0;
    let max = 0;
    const result = await runWorkers([1, 2, 3, 4, 5], {
        concurrency: 2,
        async handle(item) {
            active++;
            max = Math.max(active, max);
            await sleep(10);
            active--;
            if (item === 2) throw new Error('failed');
            return item;
        },
    });
    assert.equal(max, 2);
    assert.deepEqual(result, { completed: 5, successes: 4, failures: 1, total: 5 });
});

test('stops taking jobs and waits for in-flight work after cancellation', async () => {
    const controller = new AbortController();
    const completed = [];
    await runWorkers([1, 2, 3, 4, 5], {
        concurrency: 2,
        shouldStop: () => controller.signal.aborted,
        async handle(item) {
            await sleep(item * 10);
            controller.abort();
            return item;
        },
        onResult: ({ value }) => completed.push(value),
    });
    assert.deepEqual(completed, [1, 2]);
});

test('retries transient failures but stops on permanent errors and HTTP 403', async t => {
    const seen = [];
    const origin = await mockServer(t, (request, response) => {
        seen.push(request.url);
        const attempts = seen.filter(url => url === request.url).length;
        if (request.url === '/retry') return respond(response, attempts === 1 ? 503 : 200);
        if (request.url === '/missing') return respond(response, 404);
        if (request.url === '/mime') return respond(response, 200, '{}', { 'content-type': 'application/json' });
        respond(response, 403);
    });
    const http = client();
    assert.equal((await http.fetchHtml(origin + '/retry')).attempts, 2);
    await assert.rejects(http.fetchHtml(origin + '/missing'), { statusCode: 404, attempts: 1 });
    await assert.rejects(http.fetchHtml(origin + '/mime'), /Content-Type/);
    await assert.rejects(http.fetchHtml(origin + '/denied'), { statusCode: 403, attempts: 1 });
    await assert.rejects(http.fetchHtml(origin + '/never'), { statusCode: 403, attempts: 1 });
    assert.deepEqual(seen, ['/retry', '/retry', '/missing', '/mime', '/denied']);
});

test('enforces a global cooldown after 429 even if retries are exhausted', async t => {
    const now = new Date('2026-12-01T00:00:00Z').valueOf();
    assert.equal(retryAfterMs('Tue, 01 Dec 2026 00:00:04 GMT', now), 4000);
    assert.equal(retryAfterMs('2', now), 2000);
    assert.equal(retryAfterMs('invalid'), null);

    const seen = [];
    const origin = await mockServer(t, (request, response) => {
        seen.push(Date.now());
        if (request.url === '/limited') return respond(response, 429, '', { 'retry-after': '1' });
        respond(response);
    });
    const http = client({ retries: 0 });
    await assert.rejects(http.fetchHtml(origin + '/limited'), { statusCode: 429 });
    await http.fetchHtml(origin + '/another-worker');
    assert.ok(seen[1] - seen[0] >= 980);
});

test('spaces request starts, times out while reading, and aborts queued work', async t => {
    const seen = [];
    const origin = await mockServer(t, (request, response) => {
        seen.push([request.url, Date.now()]);
        if (request.url === '/slow') {
            response.writeHead(200, { 'content-type': 'text/html' });
            response.write('<html>');
            return;
        }
        respond(response);
    });
    const http = client({ delay: 90, timeout: 300, retries: 0 });
    await Promise.all([http.fetchHtml(origin + '/one'), http.fetchHtml(origin + '/two')]);
    assert.ok(seen[1][1] - seen[0][1] >= 65);
    const controller = new AbortController();
    const queued = http.fetchHtml(origin + '/cancelled', { queueSignal: controller.signal });
    controller.abort();
    await assert.rejects(queued, { name: 'AbortError' });
    await assert.rejects(http.fetchHtml(origin + '/slow'), { message: 'Request timeout', attempts: 1 });
    assert.ok(!seen.some(([route]) => route === '/cancelled'));
});

test('shutdown closes HTTP admission while allowing an in-flight response to finish', async t => {
    let finishActive;
    let started;
    const activeStarted = new Promise(resolve => { started = resolve; });
    const seen = [];
    const origin = await mockServer(t, (request, response) => {
        seen.push(request.url);
        if (request.url !== '/active') return respond(response);
        finishActive = () => respond(response);
        started();
    });
    const http = client({ delay: 500 });
    const stop = new AbortController();
    const settings = { queueSignal: stop.signal };
    const active = http.fetchHtml(origin + '/active', settings);
    await activeStarted;
    const queued = http.fetchHtml(origin + '/queued', settings);
    stop.abort();
    finishActive();
    await assert.rejects(queued, { name: 'AbortError' });
    assert.equal((await active).html, '<html></html>');
    assert.deepEqual(seen, ['/active']);
});

test('scraper persists failures, retries them and resumes from the URL cache', async t => {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'fivem-orchestrator-'));
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    const html = await fs.readFile(path.join(__dirname, 'fixtures', 'ped-detail.html'), 'utf8');
    const listing = await fs.readFile(path.join(__dirname, 'fixtures', 'ped-list.html'), 'utf8');
    const { load } = require('cheerio');
    const $ = load(listing);
    $('main > a').slice(1).remove();
    $('nav, .tabular-nums').remove();
    const seen = [];
    let unavailable = true;
    const baseUrl = await mockServer(t, (request, response) => {
        seen.push(request.url);
        if (request.url.endsWith('/ped')) return respond(response, 200, $.html());
        if (unavailable) return respond(response, 503);
        respond(response, 200, html);
    });
    const logger = createLogger(false, { log() {}, error() {} });
    const options = { ...defaults, type: 'ped', output, baseUrl, retries: 0, delay: 0 };
    const read = async file => JSON.parse(await fs.readFile(path.join(output, file), 'utf8'));

    assert.equal(await scrape(options, {}, logger), 1);
    const [failure] = await read('failed/ped.json');
    assert.equal(failure.statusCode, 503);
    assert.equal(failure.attempts, 1);
    unavailable = false;
    assert.equal(await scrape({ ...options, retryFailed: true }, {}, logger), 0);
    assert.deepEqual(await read('failed/ped.json'), []);
    assert.deepEqual(await read('peds.json'), [require('../peds.json')[0]]);
    assert.equal(await scrape(options, {}, logger), 0);
    assert.deepEqual(seen, ['/models/fivem/ped', '/models/fivem/ped/a_c_boar', '/models/fivem/ped/a_c_boar']);
});
