'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { load } = require('cheerio');
const models = require('../config/models');
const { parseModel, parseHash, parseNumber, parseDimensions } = require('../src/parser');

const expected = {
    vehicle: ['adder', '0xB779A091', 22090, 'patchday10ng'],
    ped: ['a_c_boar', '0xCE5FF074', 2422, 'Base game'],
    weapon: ['WEAPON_ACIDPACKAGE', '0xF7F1E25E', 145, 'mpchristmas3'],
    prop: ['02gate3_l', '0xB46D89EC', 110, 'Base game'],
    map: ['26_1_p26_01_additions_gapfix01', '0x90EB54D8', 8, 'patch2026_01'],
    interior: ['apa_anim_caustic_p001', '0x86CE818E', 24, 'mpapartment'],
};
const fixture = type => readFileSync(path.join(__dirname, 'fixtures', type + '-detail.html'), 'utf8');

for (const [type, config] of Object.entries(models)) {
    test('parses actual ' + type + ' detail card', () => {
        const [identifier, hex, triangles, pack] = expected[type];
        const model = parseModel(fixture(type), config, 'https://electron-services.com' + config.path + '/' + identifier);
        assert.equal(model[config.identifier], identifier);
        assert.equal(model.hash.hex, hex);
        assert.equal(model.triangles, triangles);
        assert.equal(model.pack, pack);
        assert.ok(model.size.width >= 0);
        if (type === 'vehicle') assert.deepEqual(model, require('../vehicles.json')[0]);
        if (type === 'ped') assert.deepEqual(model, require('../peds.json')[0]);
    });
}

test('normalizes numbers, missing values and three dimensions', () => {
    assert.equal(parseNumber(' 22,090 '), 22090);
    assert.equal(parseNumber('1\u202f234.5'), 1234.5);
    assert.equal(parseNumber('1,00'), null);
    assert.equal(parseNumber('—'), null);
    assert.deepEqual(parseDimensions('1.92 × 4.34 × 1.16 m'), { width: 1.92, length: 4.34, height: 1.16 });
    assert.equal(parseDimensions('1 × 2 × 3 × 4'), null);
});

test('converts hexadecimal and verifies signed, unsigned and range', () => {
    assert.deepEqual(parseHash({ hex: '0x01' }), { signed: 1, unsigned: 1, hex: '0x00000001' });
    assert.deepEqual(parseHash({ signed: '-1', unsigned: '4,294,967,295', hex: 'ffffffff' }),
        { signed: -1, unsigned: 4294967295, hex: '0xFFFFFFFF' });
    assert.throws(() => parseHash({ signed: '1', unsigned: '2' }), /mismatch/);
    assert.throws(() => parseHash({ signed: '-2147483649' }), /32-bit/);
    assert.throws(() => parseHash({ signed: '2147483648' }), /32-bit/);
    assert.throws(() => parseHash({ unsigned: '4294967296' }), /32-bit/);
    assert.throws(() => parseHash({ hex: '0x1G' }), /32-bit/);
});

test('isolates empty field rows and rejects missing identifiers or URL mismatches', () => {
    const $ = load(fixture('vehicle'));
    const rows = $(models.vehicle.detailRows);
    const row = label => rows.filter((_, element) => $(element).children().first().text() === label);
    row('Make').children().last().empty().append('<button>Copy</button><svg><title>Noise</title></svg>');
    row('Pack').children().last().html('Base &amp; update');
    const model = parseModel($.html(), models.vehicle);
    assert.equal(model.make, null);
    assert.equal(model.class, 'super');
    assert.equal(model.pack, 'Base & update');
    assert.throws(() => parseModel($.html(), models.vehicle, 'https://electron-services.com/models/fivem/vehicle/airbus'), /Identifier/);
    row('Spawn code').remove();
    assert.throws(() => parseModel($.html(), models.vehicle), /required field: spawnCode/);
});
