'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { modelKey } = require('./utils');

function backupName(file, reason) {
    return file + '.' + reason + '.' + Date.now() + '-' + randomUUID();
}

async function readOptional(file) {
    try {
        return await fs.readFile(file, 'utf8');
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return null;
    }
}

/** Write and sync a temporary file in the destination directory before renaming it. */
async function atomicWrite(file, contents) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporary = file + '.' + randomUUID() + '.tmp';
    const handle = await fs.open(temporary, 'wx');
    try {
        try {
            await handle.writeFile(contents, 'utf8');
            await handle.sync();
        } finally {
            await handle.close();
        }
        await fs.rename(temporary, file);
    } finally {
        await fs.rm(temporary, { force: true });
    }
}

/** Read a JSON array and preserve the original bytes of malformed files. */
async function readArray(file, logger, validate = () => true) {
    const raw = await readOptional(file);
    if (raw === null || !raw.trim()) return null;
    try {
        const data = JSON.parse(raw.trim());
        if (!Array.isArray(data) || !data.every(validate)) throw new SyntaxError('Invalid JSON array');
        return data;
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        const backup = backupName(file, 'corrupted');
        await fs.rename(file, backup);
        logger?.warn('Backed up invalid JSON: ' + backup);
        return null;
    }
}

/** Atomically write an array in readable JSON. */
async function writeArray(file, values) {
    await atomicWrite(file, JSON.stringify(values, null, 4) + '\n');
}

/** Serialize file operations and surface write failures on flush. */
function createWriteQueue() {
    let tail = Promise.resolve();
    return {
        add(operation) {
            tail = tail.then(operation);
            // Keep the rejection observable through flush without an unhandled rejection.
            tail.catch(() => {});
            return tail;
        },
        flush: () => tail,
    };
}

function sortByIdentifier(values, identifier) {
    return [...values].sort((a, b) => {
        const first = modelKey(a[identifier]);
        const second = modelKey(b[identifier]);
        return first < second ? -1 : Number(first > second);
    });
}

/** Load saved models and replay complete checkpoint entries for one category. */
async function openStorage({ output, type, config, checkpointInterval, logger }) {
    const file = path.join(output, config.output);
    const failedFile = path.join(output, 'failed', type + '.json');
    const journal = path.join(output, type + '.jsonl');
    const validIdentifier = value => typeof value === 'string' && value.trim().length > 0;
    const validModel = record => validIdentifier(record?.[config.identifier]);
    const validFailure = record => validIdentifier(record?.identifier) && typeof record.url === 'string';
    const original = await readArray(file, logger, validModel);
    const originalFailures = await readArray(failedFile, logger, validFailure);
    const models = new Map();
    const failures = new Map();
    const queue = createWriteQueue();
    let pending = [];
    let hasJournal = false;
    for (const model of original ?? []) models.set(modelKey(model[config.identifier]), model);
    for (const failure of originalFailures ?? []) failures.set(modelKey(failure.identifier), failure);

    function apply(entry) {
        if (entry.model) {
            models.set(modelKey(entry.model[config.identifier]), entry.model);
            failures.delete(modelKey(entry.identifier));
        } else {
            failures.set(modelKey(entry.identifier), entry.failure);
        }
    }

    const raw = await readOptional(journal);
    if (raw !== null) {
        hasJournal = true;
        const lines = raw.split('\n');
        let damaged = Boolean(lines.pop());
        const goodLines = [];
        for (const line of lines) {
            try {
                const entry = JSON.parse(line);
                if (!validIdentifier(entry?.identifier) ||
                    !(entry.model ? validModel(entry.model) : validFailure(entry.failure))) {
                    throw new SyntaxError('Invalid journal entry');
                }
                apply(entry);
                goodLines.push(line + '\n');
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
                damaged = true;
            }
        }
        if (damaged) {
            const backup = backupName(journal, 'corrupted');
            await fs.copyFile(journal, backup);
            await atomicWrite(journal, goodLines.join(''));
            logger?.warn('Backed up damaged checkpoint: ' + backup);
        }
    }

    function checkpoint() {
        if (!pending.length) return queue.flush();
        const batch = pending;
        pending = [];
        return queue.add(async () => {
            await fs.mkdir(output, { recursive: true });
            const handle = await fs.open(journal, 'a');
            try {
                await handle.writeFile(batch.map(entry => JSON.stringify(entry) + '\n').join(''), 'utf8');
                await handle.sync();
                hasJournal = true;
            } finally {
                await handle.close();
            }
            logger?.checkpoint();
        });
    }

    return {
        file, models, failures,
        /** Record an outcome and append a batch at the configured interval. */
        async record(entry) {
            apply(entry);
            pending.push(entry);
            if (pending.length >= checkpointInterval) await checkpoint();
        },
        /** Publish consistent snapshots and remove the journal only after both succeed. */
        async finish() {
            await checkpoint();
            const sortedModels = sortByIdentifier(models.values(), config.identifier);
            const sortedFailures = sortByIdentifier(failures.values(), 'identifier');
            await queue.add(async () => {
                if (!isDeepStrictEqual(original, sortedModels)) {
                    if (await readOptional(file) !== null) await fs.copyFile(file, backupName(file, 'backup'));
                    await writeArray(file, sortedModels);
                }
                if (!isDeepStrictEqual(originalFailures, sortedFailures)) await writeArray(failedFile, sortedFailures);
                if (hasJournal) await fs.rm(journal);
            });
            await queue.flush();
        },
    };
}

module.exports = { atomicWrite, readArray, writeArray, createWriteQueue, openStorage };
