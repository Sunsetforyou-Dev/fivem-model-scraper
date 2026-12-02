'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { load } = require('cheerio');
const { ped } = require('../config/models');
const { discoverLinks, parseListing } = require('../src/pagination');

const baseUrl = 'https://electron-services.com';
const html = readFileSync(path.join(__dirname, 'fixtures', 'ped-list.html'), 'utf8');

test('reads the real page count, total, next URL and detail links', () => {
    const page = parseListing(html, baseUrl + ped.path, ped);
    assert.equal(page.totalPages, 19);
    assert.equal(page.totalItems, 1118);
    assert.equal(page.next.href, baseUrl + ped.path + '?page=2');
    assert.equal(page.links[0].identifier, 'a_c_boar');
});

function excerpt(indexes, { next = false, pages, items } = {}) {
    const $ = load(html);
    $('main > a').each((index, element) => {
        if (!indexes.includes(index)) $(element).remove();
    });
    $('nav').remove();
    $(ped.countSelector).text(items ?? '');
    if (pages) $('main').attr('data-total-pages', pages);
    if (next) $('main').append('<a rel="next" href="?page=2">Next</a>');
    return $.html();
}

function discover(pages, extra = {}) {
    return discoverLinks({
        baseUrl, config: ped,
        fetchHtml: async url => ({ html: pages[Number(new URL(url).searchParams.get('page') ?? 1) - 1] }),
        ...extra,
    });
}

test('follows next and deduplicates overlapping pages', async () => {
    const result = await discover([excerpt([0, 1], { next: true }), excerpt([1, 2])]);
    assert.equal(result.complete, true);
    assert.deepEqual(result.links.map(link => link.identifier), ['a_c_boar', 'a_c_boar_02', 'a_c_cat_01']);
});

test('uses totals to build a page URL when no next link is present', async () => {
    const result = await discover([excerpt([0, 1], { pages: 2, items: 3 }), excerpt([2])]);
    assert.equal(result.links.length, 3);
});

test('rejects repeated and empty pages when the catalog is incomplete', async () => {
    const first = excerpt([0, 1], { pages: 3 });
    await assert.rejects(discover([first, first]), /Incomplete pagination/);
    await assert.rejects(discover([first, excerpt([])]), /Incomplete pagination/);
    await assert.rejects(discover([excerpt([])]), /No model URLs/);
    assert.deepEqual(await discover([excerpt([], { items: 0 })]), { complete: true, links: [], totalItems: 0 });
});

test('bounds discovery with a per-run limit and reports partial results', async () => {
    const result = await discover([html], { limit: 1 });
    assert.equal(result.complete, false);
    assert.ok(result.links.length >= 1);
});
