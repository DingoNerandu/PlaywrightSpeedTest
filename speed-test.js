const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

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

        const resources = window.performance.getEntriesByType('resource').map(r => ({
            name: r.name,
            duration: r.duration,
            initiatorType: r.initiatorType
        }));

        if (!nav) return null;

        return {
            TTFB: nav.responseStart - nav.requestStart,
            FCP: fcp,
            DCL: nav.domContentLoadedEventEnd - nav.startTime,
            Load: nav.loadEventEnd - nav.startTime,
            resources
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

    const resourceMap = new Map();
    results.forEach(run => {
        if (run.resources) {
            run.resources.forEach(res => {
                if (!resourceMap.has(res.name)) {
                    resourceMap.set(res.name, { sum: 0, count: 0, type: res.initiatorType });
                }
                const entry = resourceMap.get(res.name);
                entry.sum += res.duration;
                entry.count += 1;
            });
        }
    });

    const resources = {};
    resourceMap.forEach((val, key) => {
        resources[key] = {
            duration: Math.round(val.sum / val.count),
            type: val.type
        };
    });

    return {
        name,
        'Load (ms)': avg('Load'),
        'FCP (ms)': avg('FCP'),
        'TTFB (ms)': avg('TTFB'),
        'DCL (ms)': avg('DCL'),
        'Status': 'OK',
        resources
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
    const validResults = results.filter(r => !r.error);

    console.log('\n--- Final Average Results ---');
    console.table(validResults, ['name', 'Load (ms)', 'FCP (ms)', 'TTFB (ms)', 'DCL (ms)']);

    console.log('\nLegend:');
    console.log(' TTFB = Time to First Byte');
    console.log(' FCP  = First Contentful Paint');
    console.log(' DCL  = DOMContentLoaded');
    console.log(' Load = Window Load Event');

    console.log('\n--- Individual Network Requests (Average Duration in ms) ---');

    const allUrls = new Set();
    validResults.forEach(r => {
        if (r.resources) {
            Object.keys(r.resources).forEach(url => allUrls.add(url));
        }
    });

    const resourceTable = [];
    Array.from(allUrls).forEach(url => {
        const row = {
            'Resource': url,
            'Type': 'unknown'
        };

        for (const r of validResults) {
            if (r.resources && r.resources[url]) {
                row['Type'] = r.resources[url].type || 'unknown';
                break;
            }
        }

        for (const r of validResults) {
            if (r.resources && r.resources[url]) {
                row[r.name] = r.resources[url].duration;
            } else {
                row[r.name] = '-';
            }
        }
        resourceTable.push(row);
    });

    resourceTable.sort((a, b) => a.Type.localeCompare(b.Type) || a.Resource.localeCompare(b.Resource));

    const totalRow = { 'Resource': 'TOTAL', 'Type': '-' };
    validResults.forEach(r => {
        let sum = 0;
        resourceTable.forEach(row => {
            if (typeof row[r.name] === 'number') {
                sum += row[r.name];
            }
        });
        totalRow[r.name] = sum;
    });
    resourceTable.push(totalRow);

    const columns = ['Resource', 'Type', ...validResults.map(r => r.name)];
    console.table(resourceTable, columns);

    generateHtmlReport(validResults, resourceTable, columns);
}

function generateHtmlReport(validResults, resourceTable, columns) {
    let html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Speed Test Results</title>
<style>
    body { font-family: sans-serif; margin: 2rem; background: #f9f9f9; color: #333; }
    h1, h2 { color: #222; }
    .table-container { overflow-x: auto; background: #fff; padding: 1rem; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); margin-bottom: 2rem; }
    table { border-collapse: collapse; width: 100%; white-space: nowrap; }
    th, td { border: 1px solid #eee; padding: 12px; text-align: left; max-width: 600px; overflow: hidden; text-overflow: ellipsis; }
    th { cursor: pointer; background-color: #f4f4f4; user-select: none; position: relative; resize: horizontal; overflow: auto; min-width: 100px; }
    th:hover { background-color: #e4e4e4; }
    th.asc::after { content: ' \\25B2'; font-size: 0.8em; }
    th.desc::after { content: ' \\25BC'; font-size: 0.8em; }
    .num { text-align: right; font-family: monospace; }
    tfoot td { font-weight: bold; background-color: #f4f4f4; border-top: 2px solid #ccc; }
</style>
</head>
<body>
<h1>Performance Speed Test Results</h1>

<h2>Average Results</h2>
<div class="table-container">
<table id="avgTable">
    <thead>
        <tr>
            <th>Name</th>
            <th>Load (ms)</th>
            <th>FCP (ms)</th>
            <th>TTFB (ms)</th>
            <th>DCL (ms)</th>
        </tr>
    </thead>
    <tbody>
`;
    validResults.forEach(r => {
        html += `        <tr>
            <td>${r.name}</td>
            <td class="num">${r['Load (ms)']}</td>
            <td class="num">${r['FCP (ms)']}</td>
            <td class="num">${r['TTFB (ms)']}</td>
            <td class="num">${r['DCL (ms)']}</td>
        </tr>\n`;
    });

    html += `    </tbody>
</table>
</div>

<h2>Individual Network Requests (ms)</h2>
<div class="table-container">
<table id="resTable">
    <thead>
        <tr>
`;
    columns.forEach(col => {
        html += `            <th>${col}</th>\n`;
    });
    html += `        </tr>
    </thead>
    <tbody>
`;
    const dataRows = resourceTable[resourceTable.length - 1]?.Resource === 'TOTAL' 
        ? resourceTable.slice(0, -1) 
        : resourceTable;
    const totalRow = resourceTable[resourceTable.length - 1]?.Resource === 'TOTAL' 
        ? resourceTable[resourceTable.length - 1] 
        : null;

    dataRows.forEach(row => {
        html += `        <tr>\n`;
        columns.forEach(col => {
            const val = row[col];
            const isNum = typeof val === 'number';
            html += `            <td class="${isNum ? 'num' : ''}" title="${String(val).replace(/"/g, '&quot;')}">${val}</td>\n`;
        });
        html += `        </tr>\n`;
    });

    html += `    </tbody>\n`;

    if (totalRow) {
        html += `    <tfoot>\n        <tr>\n`;
        columns.forEach(col => {
            const val = totalRow[col];
            const isNum = typeof val === 'number';
            html += `            <td class="${isNum ? 'num' : ''}" title="${String(val).replace(/"/g, '&quot;')}">${val}</td>\n`;
        });
        html += `        </tr>\n    </tfoot>\n`;
    }

    html += `</table>
</div>

<script>
function sortTable(tableId) {
    const table = document.getElementById(tableId);
    if (!table) return;
    const headers = table.querySelectorAll('thead th');
    
    headers.forEach((header, index) => {
        header.addEventListener('click', () => {
            const tbody = table.querySelector('tbody');
            const rows = Array.from(tbody.querySelectorAll('tr'));
            const isAsc = header.classList.contains('asc');
            
            headers.forEach(h => h.classList.remove('asc', 'desc'));
            header.classList.add(isAsc ? 'desc' : 'asc');
            
            rows.sort((a, b) => {
                const aText = a.children[index].textContent.trim();
                const bText = b.children[index].textContent.trim();
                
                const aNum = parseFloat(aText);
                const bNum = parseFloat(bText);
                
                if (!isNaN(aNum) && !isNaN(bNum) && aText !== '-' && bText !== '-') {
                    return isAsc ? bNum - aNum : aNum - bNum;
                }
                if (aText === '-' && bText !== '-') return isAsc ? -1 : 1;
                if (bText === '-' && aText !== '-') return isAsc ? 1 : -1;
                
                return isAsc ? bText.localeCompare(aText) : aText.localeCompare(bText);
            });
            
            tbody.append(...rows);
        });
    });
}

sortTable('avgTable');
sortTable('resTable');
</script>
</body>
</html>`;

    const outputPath = path.join(process.cwd(), 'speed-test-results.html');
    fs.writeFileSync(outputPath, html, 'utf-8');
    console.log(`\nDetailed HTML report saved to: ${outputPath}\n`);
}

main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
