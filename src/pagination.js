'use strict';

const { load } = require('cheerio');
const { detailLink, modelKey, resolveUrl } = require('./utils');
const { parseNumber } = require('./parser');

/** Extract detail links and pagination metadata from a listing. */
function parseListing(html, address, config) {
    const $ = load(html);
    const current = new URL(address);
    const pageOf = url => {
        const raw = url.searchParams.get('page') ?? '1';
        return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0;
    };
    const page = pageOf(current);
    const links = [];
    const numbered = new Map();
    let next;
    let totalPages = Number($('[data-total-pages]').first().attr('data-total-pages')) || 0;
    const count = config.countSelector ? $(config.countSelector).first().text() : '';
    const totalItems = parseNumber(count || $('[data-total-items]').first().attr('data-total-items'));

    $(config.listingLinks).each((_, el) => {
        const link = detailLink($(el).attr('href'), current, config);
        if (link) links.push(link);
    });
    $(config.paginationLinks).each((_, element) => {
        const anchor = $(element);
        if (anchor.attr('aria-disabled') === 'true') return;
        const url = resolveUrl(anchor.attr('href'), current);
        if (!url || url.origin !== current.origin || url.pathname.replace(/\/$/, '') !== config.path) return;
        url.hash = '';
        for (const [name, value] of Object.entries(config.query ?? {})) url.searchParams.set(name, value);
        const target = pageOf(url);
        const label = anchor.attr('aria-label') || anchor.text().trim();
        const rel = (anchor.attr('rel') ?? '').split(/\s+/);
        if (rel.includes('next') || /^next(?:\s+page)?$/i.test(label)) {
            if (target > page || !url.searchParams.has('page')) next ??= url;
        }
        if (target > 0 && (/^(?:page\s+)?\d+$/i.test(label) || rel.includes('last'))) {
            numbered.set(target, url);
            totalPages = Math.max(totalPages, target);
        }
    });
    return { links, next, numbered, totalPages, totalItems, page };
}

/** Follow live pagination and stop before caching a known incomplete catalog. */
async function discoverLinks({ baseUrl, config, fetchHtml, signal, limit, eligible = () => true, onPage }) {
    let address = new URL(config.path, baseUrl);
    for (const [name, value] of Object.entries(config.query ?? {})) address.searchParams.set(name, value);
    const visited = new Set();
    const links = new Map();
    let totalPages = 0;
    let totalItems = null;
    let scanned = 0;
    let eligibleCount = 0;
    let expectedMore = false;

    while (address && !visited.has(address.href)) {
        signal?.throwIfAborted();
        visited.add(address.href);
        const { html } = await fetchHtml(address.href, { signal });
        const listing = parseListing(html, address.href, config);
        const page = listing.page || scanned + 1;
        scanned++;
        totalPages = Math.max(totalPages, listing.totalPages);
        totalItems = listing.totalItems ?? totalItems;
        const before = links.size;
        for (const link of listing.links) {
            const key = config.identifierInUrl ? modelKey(link.identifier) : link.url;
            if (!links.has(key)) {
                links.set(key, link);
                if (limit && eligible(link)) eligibleCount++;
            }
        }
        const moreByCount = totalItems !== null && links.size < totalItems;
        const reachedCount = totalItems !== null && links.size >= totalItems;
        expectedMore = Boolean(listing.next || page < totalPages || moreByCount);
        onPage?.({ page: scanned, totalPages, found: links.size, totalItems });
        if (limit && eligibleCount >= limit && expectedMore) {
            return { links: [...links.values()], complete: false, totalItems };
        }
        if (reachedCount && !expectedMore) break;
        if (before === links.size || !expectedMore) break;
        const nextPage = page + 1;
        address = listing.next ?? listing.numbered.get(nextPage);
        if (!address && (page < totalPages || moreByCount)) {
            address = new URL(config.path, baseUrl);
            for (const [name, value] of Object.entries(config.query ?? {})) address.searchParams.set(name, value);
            address.searchParams.set('page', nextPage);
        }
    }

    if (expectedMore) throw new Error('Incomplete pagination: empty or repeated page before the end of ' + config.path);
    if (!links.size && totalItems !== 0) throw new Error('No model URLs found at ' + config.path);
    return { links: [...links.values()], complete: true, totalItems };
}

module.exports = { parseListing, discoverLinks };
