'use strict';

/** Run a bounded shared queue, draining started work before returning. */
async function runWorkers(items, {
    concurrency, handle, onResult, shouldStop = () => false, stopOnError = () => false,
}) {
    if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error('Invalid worker concurrency');
    let index = 0;
    let fatal;
    const progress = { completed: 0, successes: 0, failures: 0, total: items.length };

    async function work() {
        while (!fatal && !shouldStop() && index < items.length) {
            const item = items[index++];
            let outcome;
            try {
                outcome = { item, value: await handle(item) };
            } catch (error) {
                outcome = { item, error };
                if (stopOnError(error)) fatal ??= error;
            }
            progress.completed++;
            if (outcome.error) progress.failures++;
            else progress.successes++;
            try {
                await onResult?.(outcome, { ...progress });
            } catch (error) {
                fatal ??= error;
            }
        }
    }

    const settled = await Promise.allSettled(Array.from({ length: Math.min(concurrency, items.length) }, work));
    const rejected = settled.find(result => result.status === 'rejected');
    if (fatal || rejected) throw fatal ?? rejected.reason;
    return progress;
}

module.exports = { runWorkers };
