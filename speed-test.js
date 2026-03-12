const { chromium } = require('playwright');

async function measureSpeed(url, options = {}) {
    const {
        headless = true,
        channel = undefined,
        runs = 3,
        name = 'Playwright'
    } = options;

    const results = [];
    let browser;

    try {
        const launchOptions = {
            headless,
            channel,
            args: [
                '--disable-blink-features=AutomationControlled',
                '--disable-infobars',
                '--no-sandbox',
                '--disable-setuid-sandbox'
            ]
        };

        browser = await chromium.launch(launchOptions);
    } catch (e) {
        return { name, error: e.message.split('\n')[0] };
    }

    try {
        for (let i = 1; i <= runs; i++) {
            const context = await browser.newContext({
                ignoreHTTPSErrors: true
            });
            const page = await context.newPage();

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
                } catch (err) {}
            });

            const start = Date.now();
            await page.goto(url, { waitUntil: 'load', timeout: 60000 });
            
            // Wait slightly for metrics to settle
            await page.waitForTimeout(500);

            const metrics = await page.evaluate(() => {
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

            if (metrics) {
                results.push(metrics);
            }

            await context.close();
        }
    } finally {
        if (browser) await browser.close();
    }

    if (results.length === 0) {
        return { name, error: 'No metrics gathered' };
    }

    const avg = {
        name,
        'Load (ms)': Math.round(results.reduce((acc, r) => acc + r.Load, 0) / results.length),
        'FCP (ms)': Math.round(results.reduce((acc, r) => acc + r.FCP, 0) / results.length),
        'TTFB (ms)': Math.round(results.reduce((acc, r) => acc + r.TTFB, 0) / results.length),
        'DCL (ms)': Math.round(results.reduce((acc, r) => acc + r.DCL, 0) / results.length),
        'Status': 'OK'
    };

    return avg;
}

async function main() {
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
            console.log(`Skipped (${result.error.includes('executablePath') ? 'Browser not found' : result.error})`);
        } else {
            console.log('Done.');
            results.push(result);
        }
    }

    console.log('\n--- Final Average Results ---');
    console.table(results.filter(r => r.name), ['name', 'Load (ms)', 'FCP (ms)', 'TTFB (ms)', 'DCL (ms)']);
    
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
