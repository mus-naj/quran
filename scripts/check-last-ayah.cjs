// «في الآية الأخيرة»: the search box, its completion, the saved link, and the manual search.
// Usage: node scripts/check-last-ayah.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const openManualSearch = require('./open-manual-search.cjs');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const shots = process.env.LAST_AYAH_SCREENSHOT;

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        await Promise.all([1280, 390].map(async (width) => {
            const errors = [];
            const open = async (address) => {
                const page = await browser.newPage({ viewport: { width, height: 900 } });
                page.on('pageerror', (error) => errors.push(error.message));
                await openManualSearch(page);
                await page.goto(address);
                return page;
            };
            const results = async (page) => {
                await page.locator('#data-list > li').first().waitFor();
                return Number(/(\d+) آية/.exec(await page.locator('.results-summary').innerText())[1]);
            };

            const page = await open(base + '#!/search');
            await page.locator('#assistant-request').fill('الله في الآ');
            await page.getByRole('option', { name: 'في الآية الأخيرة' }).first().click();
            assert.equal(await page.locator('#assistant-request').inputValue(), 'الله، في الآية الأخيرة');
            if (shots) await page.screenshot({ path: shots + '-' + width + '-box.png' });
            await page.locator('.assistant-search').click();
            const every = await results(page);
            assert.ok(every > 10 && every < 114);
            const manual = page.locator('.last-ayah-option input');
            assert.ok(await manual.isChecked());
            assert.ok(await page.locator('.reference-filters input[type=number]').isDisabled());
            if (shots) {
                await page.locator('.results-summary').evaluate((element) => element.scrollIntoView());
                await page.screenshot({ path: shots + '-' + width + '-results.png' });
                await page.locator('.reference-filters').screenshot({ path: shots + '-' + width + '-manual.png' });
            }

            // The link opens the same search.
            const linked = await open(page.url());
            assert.equal(await results(linked), every);
            assert.ok(await linked.locator('.last-ayah-option input').isChecked());
            await linked.close();

            // Without it, the same parts are searched for in every ayah.
            await manual.uncheck();
            await page.locator('.reference-filters input[type=number]:enabled').waitFor({ timeout: 5000 });
            await page.locator('.primary-search').click();
            await page.waitForFunction((old) => Number(/(\d+) آية/.exec(document.querySelector('.results-summary')?.textContent || '')?.[1]) > old, every);
            await manual.check();
            await page.locator('.primary-search').click();
            await page.waitForFunction((old) => Number(/(\d+) آية/.exec(document.querySelector('.results-summary')?.textContent || '')?.[1]) === old, every);
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            assert.deepEqual(errors, []);
            console.log(width + 'px: ' + every + ' ayat');
        }));
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
