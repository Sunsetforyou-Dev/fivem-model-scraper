'use strict';

const { parseArgs } = require('node:util');
const defaults = require('./config/defaults');
const models = require('./config/models');
const { scrape } = require('./src/scraper');

const numeric = { concurrency: 1, delay: 0, timeout: 1, retries: 0, limit: 1 };
const flags = ['resume', 'no-resume', 'refresh', 'retry-failed', 'list-only',
    'refresh-links', 'dry-run', 'verbose', 'help'];
const types = [...Object.keys(models), 'all'];

const help = `Usage: node scraper.js --type <${types.join('|')}> [options]

  --concurrency N   Workers (default ${defaults.concurrency})
  --delay MS        Minimum interval between requests (default ${defaults.delay})
  --timeout MS      Request timeout (default ${defaults.timeout})
  --retries N       Retries after the first attempt (default ${defaults.retries})
  --output DIR      Output directory (default ${defaults.output})
  --limit N         Bound discovery and detail work for a test run
  --resume          Use saved models and URL cache (default)
  --no-resume       Rediscover links and re-fetch details while retaining saved data
  --refresh         Re-fetch every selected detail while retaining saved data
  --retry-failed    Process only stored failures
  --list-only       Discover and print model URLs
  --refresh-links   Rediscover URLs
  --dry-run         Print the plan and configuration
  --verbose         Show debug logs
  --help            Show usage
`;

function cli(args) {
    const options = Object.fromEntries([
        ...['type', 'output', ...Object.keys(numeric)].map(key => [key, { type: 'string' }]),
        ...flags.map(key => [key, { type: 'boolean' }]),
    ]);
    const { values } = parseArgs({ args, options });
    if (values.help) return { help: true };
    if (!types.includes(values.type)) throw new Error('--type must be one of ' + types.join(', '));
    if (values.output !== undefined && !values.output.trim()) throw new Error('--output must be a directory path');
    for (const [flag, minimum] of Object.entries(numeric)) {
        if (values[flag] === undefined) continue;
        const value = Number(values[flag]);
        if (!/^\d+$/.test(values[flag]) || !Number.isSafeInteger(value) || value < minimum || value > 0x7fffffff) {
            throw new Error('--' + flag + ' must be an integer from ' + minimum + ' to 2147483647');
        }
        values[flag] = value;
    }
    if ((values.resume && values['no-resume']) ||
        (values['retry-failed'] && (values.refresh || values['list-only'] || values['refresh-links'])) ||
        (values['list-only'] && values.refresh)) {
        throw new Error('Conflicting options. See --help for the supported modes.');
    }
    const config = { ...defaults };
    for (const [key, value] of Object.entries(values)) {
        if (key === 'no-resume') config.resume = false;
        else config[key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    }
    return config;
}

async function main() {
    const options = cli(process.argv.slice(2));
    if (options.help) return console.log(help);
    if (options.dryRun) {
        console.log(JSON.stringify({
            ...options,
            plan: {
                modelTypes: options.type === 'all' ? Object.keys(models) : [options.type],
                mode: options.retryFailed ? 'retry-failed' : options.listOnly ? 'list-only' : 'details',
                links: options.retryFailed ? 'read failed records' :
                    options.resume && !options.refreshLinks ? 'use URL cache if available' : 'discover from website',
            },
        }, null, 4));
        return;
    }

    const stop = new AbortController();
    const request = new AbortController();
    let alarm;
    function shutdown(signal) {
        if (stop.signal.aborted) {
            request.abort(stop.signal.reason);
            return;
        }
        process.exitCode = signal === 'SIGINT' ? 130 : 143;
        const reason = new Error('Shutdown requested (' + signal + ')');
        console.warn('[INFO] ' + reason.message + '. Saving progress after in-flight work.');
        stop.abort(reason);
        alarm = setTimeout(() => request.abort(reason), options.shutdownGrace);
        alarm.unref();
    }
    const interrupt = () => shutdown('SIGINT');
    const terminate = () => shutdown('SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    try {
        const errors = await scrape(options, { stop: stop.signal, request: request.signal });
        if (errors && !process.exitCode) process.exitCode = 1;
    } finally {
        clearTimeout(alarm);
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', terminate);
    }
}

if (require.main === module) {
    main().catch(error => {
        console.error('[ERROR] ' + error.message);
        process.exitCode ||= 1;
    });
}
