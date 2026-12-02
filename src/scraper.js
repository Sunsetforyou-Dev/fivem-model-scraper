'use strict';

const path = require('node:path');
const configs = require('../config/models');
const { createHttpClient } = require('./http');
const { parseModel } = require('./parser');
const { runWorkers } = require('./worker');
const { openStorage, readArray, writeArray } = require('./storage');
const { discoverLinks } = require('./pagination');
const { createLogger } = require('./logger');
const { detailLink, modelKey } = require('./utils');

async function loadLinks(type, config, options, client, signal, logger, eligible) {
    const file = path.join(options.output, 'cache', type + '-links.json');
    logger.info('Loading model links...');
    if (options.resume && !options.refreshLinks) {
        const cached = await readArray(file, logger, url =>
            typeof url === 'string' && detailLink(url, options.baseUrl, config) !== null);
        if (cached) {
            const unique = new Map();
            for (const url of cached) {
                const link = detailLink(url, options.baseUrl, config);
                const key = config.identifierInUrl ? modelKey(link.identifier) : link.url;
                if (!unique.has(key)) unique.set(key, link);
            }
            logger.info('Using URL cache: ' + file);
            return { links: [...unique.values()], totalItems: unique.size };
        }
    }
    const result = await discoverLinks({
        baseUrl: options.baseUrl, config, fetchHtml: client.fetchHtml, signal,
        limit: options.limit, eligible, onPage: logger.page,
    });
    if (result.complete) await writeArray(file, result.links.map(link => link.url));
    else logger.debug('Limited discovery left the complete URL cache untouched');
    return result;
}

async function scrapeType(type, options, client, signals, logger) {
    const config = configs[type];
    const started = Date.now();
    logger.info('Model type: ' + type);
    logger.info('Concurrency: ' + options.concurrency);

    const storage = options.listOnly ? null : await openStorage({ ...options, type, config, logger });
    const eligible = item => options.retryFailed || options.refresh || !options.resume ||
        !config.identifierInUrl || !storage?.models.has(modelKey(item.identifier));
    const { links, totalItems } = options.retryFailed ? { links: [], totalItems: null } :
        await loadLinks(type, config, options, client, signals.stop, logger, eligible);
    if (options.listOnly) {
        const selected = links.slice(0, options.limit);
        for (const { url } of selected) logger.info(url);
        logger.info('Listed model URLs: ' + selected.length);
        return 0;
    }

    const previous = storage.models.size;
    const candidates = options.retryFailed ? [...storage.failures.values()] : links;
    const total = totalItems ?? candidates.length;
    const pending = candidates.filter(eligible).slice(0, options.limit);
    logger.info('Total models: ' + total);
    if (total !== candidates.length) logger.info('Discovered URLs: ' + candidates.length);
    logger.info('Cached models: ' + previous);
    logger.info('Pending models: ' + pending.length);

    let saved = 0;
    let failed = 0;
    let newModels = 0;
    try {
        await runWorkers(pending, {
            concurrency: options.concurrency,
            shouldStop: () => signals.stop?.aborted || Boolean(client.blocked),
            stopOnError: error => error.statusCode === 403,
            async handle(item) {
                const link = detailLink(item.url, options.baseUrl, config);
                if (!link) throw new Error('Invalid model URL: ' + item.url);
                const { html, attempts } = await client.fetchHtml(link.url, {
                    signal: signals.request, queueSignal: signals.stop,
                });
                try {
                    return parseModel(html, config, link.url);
                } catch (error) {
                    error.attempts = attempts;
                    throw error;
                }
            },
            async onResult({ item, value, error }, progress) {
                if (error && (error === signals.stop?.reason || error === signals.request?.reason)) return;
                if (error) failed++;
                else {
                    saved++;
                    if (!storage.models.has(modelKey(value[config.identifier]))) newModels++;
                }
                await storage.record({
                    identifier: item.identifier,
                    ...(error ? {
                        failure: {
                            identifier: item.identifier,
                            url: item.url,
                            type,
                            error: error.message,
                            attempts: error.attempts ?? 0,
                            statusCode: error.statusCode ?? null,
                            failedAt: new Date().toISOString(),
                        },
                    } : { model: value }),
                });
                logger.progress(type, value?.[config.identifier] ?? item.identifier, error, progress, started);
            },
        });
    } finally {
        await storage.finish();
        if (saved !== newModels) logger.info('Updated models: ' + (saved - newModels));
        logger.summary({
            type, total, previous, saved: newModels, failed,
            totalSaved: storage.models.size, started, output: storage.file,
        });
    }
    return failed;
}

/** Run the selected model types sequentially using one shared HTTP queue. */
async function scrape(options, signals = {}, logger = createLogger(options.verbose)) {
    const client = createHttpClient({ ...options, logger });
    const types = options.type === 'all' ? Object.keys(configs) : [options.type];
    let errors = 0;
    for (const type of types) {
        if (signals.stop?.aborted) break;
        try {
            errors += await scrapeType(type, options, client, signals, logger);
        } catch (error) {
            if (signals.stop?.aborted && error === signals.stop.reason) break;
            logger.warn(type + ': ' + error.message);
            errors++;
            if (client.blocked) break;
        }
    }
    return errors;
}

module.exports = { scrape };
