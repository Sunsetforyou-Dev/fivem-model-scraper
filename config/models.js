'use strict';

/**
 * @typedef {object} FieldConfig
 * @property {'string'|'number'|'integer'|'boolean'|'hash'|'dimensions'|'array'} type
 * @property {string} [label] Detail row label.
 * @property {object} [labels] Signed, unsigned and hex row labels for a hash.
 * @property {boolean} [required]
 *
 * @typedef {object} ModelConfig
 * @property {string} path
 * @property {string} output
 * @property {string} identifier
 * @property {Record<string, FieldConfig>} fields
 * @property {RegExp} detailPath Path pattern with a captured URL identifier.
 * @property {boolean} identifierInUrl Whether the URL identifier matches the field.
 * @property {Record<string, string>} [query] Listing parameters retained across pages.
 * @property {string} detailRows
 * @property {string} listingLinks
 * @property {string} paginationLinks
 * @property {string} countSelector
 */

const common = {
    hash: {
        type: 'hash',
        labels: { signed: 'Hash (signed)', unsigned: 'Hash (unsigned)', hex: 'Hash (hex)' },
    },
    size: { label: 'Size (w × l × h)', type: 'dimensions' },
    triangles: { label: 'Triangles', type: 'integer' },
    pack: { label: 'Pack', type: 'string' },
};

/** @returns {ModelConfig} Configuration for the observed catalog layout. */
function model(type, output, identifier, label, custom = {}) {
    const path = '/models/fivem/' + type;
    return {
        path,
        output,
        identifier,
        detailPath: new RegExp('^' + path + '/([^/]+)/?$'),
        identifierInUrl: true,
        detailRows: '[data-slot="card-content"] > div',
        listingLinks: 'main a[href]',
        paginationLinks: '[data-slot="pagination"] a[href], a[rel~="next"], link[rel~="next"]',
        countSelector: 'a[href="' + path + '"] .tabular-nums',
        fields: {
            [identifier]: { label, type: 'string', required: true },
            ...common,
            ...custom,
        },
    };
}

module.exports = {
    vehicle: model('vehicle', 'vehicles.json', 'spawnCode', 'Spawn code', {
        make: { label: 'Make', type: 'string' },
        class: { label: 'Class', type: 'string' },
    }),
    ped: model('ped', 'peds.json', 'modelName', 'Model name', {
        group: { label: 'Group', type: 'string' },
    }),
    weapon: model('weapon', 'weapons.json', 'weaponName', 'Weapon name'),
    prop: model('prop', 'props.json', 'modelName', 'Model name'),
    map: model('map', 'maps.json', 'modelName', 'Model name'),
    interior: model('interior', 'interiors.json', 'modelName', 'Model name'),
};
