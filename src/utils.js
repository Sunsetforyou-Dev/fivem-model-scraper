'use strict';

/** Normalize display whitespace from HTML text. */
function cleanText(value) {
    return value.replace(/\s+/gu, ' ').trim();
}

/** Use a case-insensitive key while preserving the display identifier in output. */
function modelKey(value) {
    return value.toLowerCase();
}

/** Resolve an HTTP(S) link, rejecting credentials and malformed input. */
function resolveUrl(value, base) {
    try {
        const url = new URL(value, base);
        if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
    } catch {
        return null;
    }
    return null;
}

/** Validate and canonicalize a detail link and decode its identifier. */
function detailLink(href, base, config) {
    const url = resolveUrl(href, base);
    if (!url || url.origin !== new URL(base).origin) return null;
    const match = config.detailPath.exec(url.pathname);
    if (!match) return null;
    try {
        const identifier = decodeURIComponent(match[1]);
        if (!identifier || /[\/\\\u0000-\u001f]/u.test(identifier)) return null;
        url.pathname = url.pathname.replace(/\/$/, '');
        url.hash = '';
        if (!config.keepDetailQuery) url.search = '';
        return { url: url.href, identifier };
    } catch (error) {
        if (!(error instanceof URIError)) throw error;
        return null;
    }
}

module.exports = { cleanText, modelKey, resolveUrl, detailLink };
