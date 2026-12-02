'use strict';

/** Format scrape progress and summaries. */
function createLogger(verbose, stream = console) {
    return {
        info: message => stream.log('[INFO] ' + message),
        warn: message => stream.error('[WARN] ' + message),
        debug: message => { if (verbose) stream.log('[DEBUG] ' + message); },
        page: ({ page, totalPages, found }) => stream.log(
            '[PAGE ' + page + '/' + (totalPages || '?') + '] Found: ' + found),
        checkpoint: () => stream.log('[CHECKPOINT] Progress saved'),
        progress(type, identifier, error, { completed, total }, started) {
            const elapsed = Math.max((Date.now() - started) / 1000, 0.001);
            const rate = completed / elapsed;
            const percentage = (100 * completed / total).toFixed(1);
            const eta = Math.ceil((total - completed) / rate);
            stream.log('[' + type.toUpperCase() + '][' + completed + '/' + total + '] ' +
                (error ? 'FAILED: ' + identifier + ' (' + error.message + ')' : 'SUCCESS: ' + identifier) +
                ' | ' + percentage + '% | ' + rate.toFixed(2) + '/s | ETA ' + eta + 's');
        },
        summary({ type, total, previous, saved, failed, totalSaved, started, output }) {
            stream.log([
                '====================================',
                '          SCRAPING SUMMARY',
                '====================================',
                'Model type:       ' + type,
                'Total models:     ' + total,
                'Previously saved: ' + previous,
                'Newly saved:      ' + saved,
                'Failed this run:  ' + failed,
                'Total saved:      ' + totalSaved,
                'Duration:         ' + ((Date.now() - started) / 1000).toFixed(2) + 's',
                'Output:           ' + output,
                '====================================',
            ].join('\n'));
        },
    };
}

module.exports = { createLogger };
