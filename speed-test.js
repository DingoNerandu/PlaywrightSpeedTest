const { chromium } = require('playwright');

/**
 * Browsers launch options configuration.
 */
function getLaunchOptions(headless, channel) {
    return {
        headless,
        channel,
        args: [
            '--disable-blink-features=AutomationControlled',
            '--disable-infobars',
            '--no-sandbox',
            '--disable-setuid-sandbox'
        ]
    };
}

/**
 * Injects a script to observe First Contentful Paint.
 */
async function setupPerformanceObserver(page) {
    await page.addInitScript(() => {
        window.perfData = { fcp: 0 };
        try {
            new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    if (entry.name === 'first-contentful-paint') {
                        window.perfData.fcp = entry.startTime;
                    }
                }
            }).observe({ type: 'paint', buffered: true });
        } catch (err) { }
    });
}

/**
 * Evaluates the page performance metrics.
 */
async function extractPerformanceMetrics(page) {
    return await page.evaluate(() => {
        const nav = window.performance.getEntriesByType('navigation')[0];
        const fcp = window.perfData?.fcp || 0;

        if (!nav) return null;

        return {
            TTFB: nav.responseStart - nav.requestStart,
            FCP: fcp,
            DCL: nav.domContentLoadedEventEnd - nav.startTime,
            Load: nav.loadEventEnd - nav.startTime,
        };
    });
}

/**
 * Runs a single speed test iteration.
 */
async function runSingleIteration(browser, url) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    let metrics = null;
    try {
        await setupPerformanceObserver(page);

        await page.goto(url, { waitUntil: 'load', timeout: 60000 });

        // Wait slightly for metrics to settle
        await page.waitForTimeout(500);

        metrics = await extractPerformanceMetrics(page);
    } finally {
        await context.close();
    }

    return metrics;
}

/**
 * Calculates the average of the gathered metrics.
 */
function calculateAverages(name, results) {
    if (results.length === 0) {
        return { name, error: 'No metrics gathered' };
    }

    const count = results.length;
    const avg = (key) => Math.round(results.reduce((acc, r) => acc + r[key], 0) / count);

    return {
        name,
        'Load (ms)': avg('Load'),
        'FCP (ms)': avg('FCP'),
        'TTFB (ms)': avg('TTFB'),
        'DCL (ms)': avg('DCL'),
        'Status': 'OK'
    };
}

/**
 * Measures the speed of a single configuration over multiple runs.
 */
async function measureSpeed(url, options = {}) {
    const {
        headless = true,
        channel = undefined,
        runs = 3,
        name = 'Playwright'
    } = options;

    let browser;
    try {
        const launchOptions = getLaunchOptions(headless, channel);
        browser = await chromium.launch(launchOptions);
    } catch (e) {
        return { name, error: e.message.split('\n')[0] };
    }

    const results = [];
    try {
        for (let i = 1; i <= runs; i++) {
            const metrics = await runSingleIteration(browser, url);
            if (metrics) {
                results.push(metrics);
            }
        }
    } finally {
        if (browser) await browser.close();
    }

    return calculateAverages(name, results);
}

/**
 * Parses arguments and prints usage instructions.
 */
function parseArguments() {
    const args = process.argv.slice(2);
    let url = args[0];
    const runs = parseInt(args[1]) || 3;

    if (!url) {
        console.error('Usage: node speed-test.js <URL> [numberOfRuns]');
        console.error('Example: node speed-test.js https://example.com 3');
        process.exit(1);
    }

    if (!url.startsWith('http')) {
        url = 'https://' + url;
    }

    return { url, runs };
}

/**
 * Main execution flow.
 */
async function main() {
    const { url, runs } = parseArguments();

    console.log(`\nStarting performance test for: ${url}`);
    console.log(`Performing ${runs} run(s) per configuration to calculate averages...\n`);

    const configurations = [
        { headless: true, channel: undefined, name: 'Playwright (Headless, Bundled)' },
        { headless: false, channel: undefined, name: 'Playwright (Windowed, Bundled)' },
        { headless: false, channel: 'chrome', name: 'Real Google Chrome (Windowed)' },
        { headless: false, channel: 'msedge', name: 'Real Microsoft Edge (Windowed)' },
    ];

    const results = [];

    for (const config of configurations) {
        process.stdout.write(`Testing: ${config.name}... `);

        const result = await measureSpeed(url, {
            headless: config.headless,
            channel: config.channel,
            runs,
            name: config.name
        });

        if (result.error) {
            const reason = result.error.includes('executablePath') ? 'Browser not found' : result.error;
            console.log(`Skipped (${reason})`);
        } else {
            console.log('Done.');
            results.push(result);
        }
    }

    printResults(results);
}

/**
 * Prints the final table of averages and the legend.
 */
function printResults(results) {
    console.log('\n--- Final Average Results ---');
    console.table(results.filter(r => !r.error), ['name', 'Load (ms)', 'FCP (ms)', 'TTFB (ms)', 'DCL (ms)']);

    console.log('\nLegend:');
    console.log(' TTFB = Time to First Byte');
    console.log(' FCP  = First Contentful Paint');
    console.log(' DCL  = DOMContentLoaded');
    console.log(' Load = Window Load Event');
}

main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
