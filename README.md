# Playwright Speed Test

A simple Node.js script that uses Playwright to measure page load performance across different browser configurations. It calculates metrics like Load, FCP, TTFB, and DCL, and records the duration of individual network requests.

## Prerequisites

- [Node.js](https://nodejs.org/) installed
- Dependencies installed:

```bash
npm install
```

## Quick Instructions

Run the script from your terminal using `node`:

```bash
node speed-test.js <URL> [numberOfRuns]
```

- `<URL>`: The website you want to test (e.g., `https://example.com`). If `http` or `https` is omitted, it defaults to `https://`.
- `[numberOfRuns]`: (Optional) The number of times to run the test per browser configuration to calculate averages. Defaults to `3`.

## Example

Measure the performance of `example.com` by running the test 5 times per browser to get solid averages:

```bash
node speed-test.js example.com 5
```

## Output

The script tests four different browser configurations:
1. Playwright (Headless, Bundled)
2. Playwright (Windowed, Bundled)
3. Real Google Chrome (Windowed)
4. Real Microsoft Edge (Windowed)

It generates two types of output:
1. **Console Output**: Prints tables summarizing the average metrics (Load, FCP, TTFB, DCL) and network durations directly in your terminal.
2. **HTML Report**: Generates a detailed, sortable `speed-test-results.html` file in the project directory that you can open in your browser for a better viewing experience.
