'use strict';

module.exports = Object.freeze({
    baseUrl: 'https://electron-services.com',
    concurrency: 3,
    delay: 1000,
    timeout: 15000,
    retries: 3,
    checkpointInterval: 10,
    resume: true,
    output: './data',
    shutdownGrace: 15000,
});
