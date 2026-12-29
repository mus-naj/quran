// While the questions page is hidden, no page links to it and its old links open an empty search.
// Usage: node scripts/check-hidden-questions.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const errors = [];
    try {
        for (const width of [390, 1280]) {
            const page = await browser.newPage({ viewport: { width, height: 844 } });
            page.on('pageerror', (error) => errors.push(error.message));
            for (const route of ['search', 'surah?id=2', 'roots', 'statistics', 'search-features']) {
                await page.goto(base + '#!/' + route);
                await page.reload();
                await page.locator('router-outlet + *').waitFor();
                await page.locator('h1:visible, h2:visible').first().waitFor();
                assert.equal(await page.locator('#main-menu a').count(), 5, route);
                assert.equal(await page.locator('a[href*="questions"]').count(), 0, route);
                assert.equal(await page.getByText(/أسئلة من القرآن|صفحة الأسئلة/).count(), 0, route);
            }
            const token = Buffer.from(JSON.stringify({ question: 'كيف أدخل الجنة؟' })).toString('base64url');
            for (const old of ['#!/questions', '#!/questions?q=v1.' + token]) {
                await page.goto(base + 'version.json');
                await page.goto(base + old);
                await page.locator('quran-search').waitFor();
                await page.waitForURL((url) => url.hash === '#!/search');
                assert.equal(await page.locator('.questions-page').count(), 0);
            }
            await page.locator('#search-container').waitFor();
            if (process.env.SCREENSHOT && width === 1280) await page.screenshot({ path: process.env.SCREENSHOT });
            await page.close();
        }
        assert.deepEqual(errors, []);
        console.log('The questions page is hidden, and its old links open the search page.');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
