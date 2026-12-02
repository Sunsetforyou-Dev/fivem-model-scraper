'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { vehicle: config } = require('../config/models');
const { readArray, writeArray, openStorage, createWriteQueue } = require('../src/storage');
const legacy = require('../vehicles.json').slice(0, 3);

async function temporary(t) {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'fivem-storage-'));
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    return output;
}

test('missing and empty files load safely and corrupted content is backed up', async t => {
    const output = await temporary(t);
    const file = path.join(output, 'empty.json');
    assert.equal(await readArray(file), null);
    await fs.writeFile(file, '   ');
    assert.equal(await readArray(file), null);
    await fs.writeFile(file, '\uFEFF[]');
    assert.deepEqual(await readArray(file), []);
    for (const raw of ['[', '{"x":1}']) {
        await fs.writeFile(file, raw);
        const before = await fs.readdir(output);
        assert.equal(await readArray(file), null);
        const backup = (await fs.readdir(output)).find(name => !before.includes(name));
        assert.match(backup, /\.corrupted\./);
        assert.equal(await fs.readFile(path.join(output, backup), 'utf8'), raw);
    }
});

test('atomic writes replace the snapshot and clean up temporary files', async t => {
    const output = await temporary(t);
    const file = path.join(output, 'nested', 'vehicles.json');
    await writeArray(file, legacy);
    await writeArray(file, legacy.slice(1));
    assert.deepEqual(await readArray(file), legacy.slice(1));
    assert.deepEqual(await fs.readdir(path.dirname(file)), ['vehicles.json']);
    await assert.rejects(readArray(path.dirname(file)), { code: 'EISDIR' });
});

test('write queue serializes operations', async () => {
    const queue = createWriteQueue();
    const order = [];
    queue.add(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        order.push(1);
    });
    queue.add(() => order.push(2));
    await queue.flush();
    assert.deepEqual(order, [1, 2]);
});

test('resume replays checkpoint successes and failures, deduplicates and preserves the original', async t => {
    const output = await temporary(t);
    const options = { output, type: 'vehicle', config, checkpointInterval: 2 };
    const file = path.join(output, config.output);
    const journal = path.join(output, 'vehicle.jsonl');
    const failure = {
        identifier: legacy[2].spawnCode,
        url: 'https://electron-services.com/models/fivem/vehicle/' + legacy[2].spawnCode,
    };
    const original = [legacy[0], legacy[0]];
    await writeArray(file, original);
    const first = await openStorage(options);
    await first.record({ identifier: legacy[1].spawnCode, model: legacy[1] });
    await first.record({ identifier: failure.identifier, failure });
    await fs.appendFile(journal, '{"identifier":');
    assert.deepEqual(await readArray(file), original);

    const resumed = await openStorage(options);
    assert.equal(resumed.models.size, 2);
    assert.deepEqual([...resumed.failures.values()], [failure]);
    await resumed.record({ identifier: failure.identifier, model: legacy[2] });
    await resumed.finish();
    assert.deepEqual(await readArray(file), legacy);
    assert.deepEqual(await readArray(path.join(output, 'failed', 'vehicle.json')), []);
    assert.equal(resumed.failures.size, 0);
    const names = await fs.readdir(output);
    assert.ok(!names.includes('vehicle.jsonl'));
    assert.ok(names.some(name => name.startsWith('vehicle.jsonl.corrupted.')));
    const backup = names.find(name => name.startsWith('vehicles.json.backup.'));
    assert.deepEqual(await readArray(path.join(output, backup)), original);
});
