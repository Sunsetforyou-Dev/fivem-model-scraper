'use strict';

const { load } = require('cheerio');
const { cleanText, modelKey, detailLink } = require('./utils');

/** Normalize unavailable values to null. */
function available(value) {
    const text = cleanText(value ?? '');
    return /^(?:|[-–—]+|n\/?a|not available|null|unknown)$/i.test(text) ? null : text;
}

/** Parse a decimal number, allowing correctly grouped thousands. */
function parseNumber(value) {
    const text = available(value)?.replace(/^−/, '-');
    if (!text || !/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+)(?:\.\d+)?|\.\d+)$/.test(text)) return null;
    const number = Number(text.replace(/[, ]/g, ''));
    return Number.isFinite(number) ? number : null;
}

/** Parse width, length and height in metres. */
function parseDimensions(value) {
    const parts = available(value)?.replace(/\s*m$/i, '').split(/\s*[×x]\s*/i);
    if (parts?.length !== 3) return null;
    const [width, length, height] = parts.map(parseNumber);
    if ([width, length, height].some(number => number === null || number < 0)) return null;
    return { width, length, height };
}

/** Validate all provided hash representations and fill missing equivalents. */
function parseHash(values) {
    const candidates = [];
    for (const [form, raw] of Object.entries(values)) {
        const text = available(raw);
        if (text === null) continue;
        const hex = form === 'hex';
        const number = hex && /^(?:0x)?[\da-f]{1,8}$/i.test(text)
            ? Number.parseInt(text.replace(/^0x/i, ''), 16)
            : hex ? null : parseNumber(text);
        const minimum = form === 'signed' ? -0x80000000 : 0;
        const maximum = form === 'signed' ? 0x7fffffff : 0xffffffff;
        if (!Number.isInteger(number) || number < minimum || number > maximum) {
            throw new Error('Invalid 32-bit hash (' + form + '): ' + text);
        }
        candidates.push(number >>> 0);
    }
    if (!candidates.length) return null;
    const [unsigned] = candidates;
    if (candidates.some(value => value !== unsigned)) throw new Error('Hash mismatch');
    return {
        signed: unsigned | 0,
        unsigned,
        hex: '0x' + unsigned.toString(16).toUpperCase().padStart(8, '0'),
    };
}

const converters = {
    string: available,
    number: parseNumber,
    integer(value) {
        const number = parseNumber(value);
        return Number.isSafeInteger(number) ? number : null;
    },
    boolean(value) {
        const text = available(value);
        if (/^(true|yes|1)$/i.test(text)) return true;
        if (/^(false|no|0)$/i.test(text)) return false;
        return null;
    },
    dimensions: parseDimensions,
    array: value => available(value)?.split(/[,;]+/).map(cleanText).filter(Boolean) ?? null,
};

/** Parse configured rows without reading text from adjacent fields. */
function parseModel(html, config, url) {
    const $ = load(html);
    $('button, svg, script, style, [aria-label="Copy"]').remove();
    const fields = new Map();
    $(config.detailRows).each((_, row) => {
        const children = $(row).children();
        if (children.length !== 2) return;
        const label = cleanText(children.eq(0).text());
        if (!fields.has(label)) fields.set(label, children.eq(1).text());
    });

    const model = {};
    for (const [name, field] of Object.entries(config.fields)) {
        const value = field.type === 'hash'
            ? parseHash(Object.fromEntries(Object.entries(field.labels).map(([form, label]) => [form, fields.get(label)])))
            : converters[field.type](fields.get(field.label));
        if (field.required && value === null) throw new Error('Missing or invalid required field: ' + name);
        model[name] = value;
    }

    if (config.identifierInUrl && url) {
        const link = detailLink(url, url, config);
        if (!link || modelKey(link.identifier) !== modelKey(model[config.identifier])) {
            throw new Error('Identifier does not match detail URL: ' + url);
        }
    }
    return model;
}

module.exports = { parseModel, parseHash, parseNumber, parseDimensions };
