// One press on a search button is enough, even while its data is still loading.
// Usage: node scripts/check-first-press.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { questionsPageShown } = require('../src/app/core/site-pages.mjs');
const openManualSearch = require('./open-manual-search.cjs');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const check = async (name, route, steps) => {
        for (const mobile of [true, false]) {
            const context = await browser.newContext({
                viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
                hasTouch: mobile,
                isMobile: mobile,
            });
            const page = await context.newPage();
            await openManualSearch(page);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            // A slow connection for the root index, the root model and the question catalog.
            await page.route(/quran-roots\.json|quran-questions\.json|weights\.bin/, async (request) => {
                await new Promise((resolve) => setTimeout(resolve, 1200));
                await request.continue();
            });
            await page.goto(base + route);
            const press = (selector) => (mobile ? page.locator(selector).tap() : page.locator(selector).click());
            await steps(page, press);
            assert.deepEqual(errors, [], name);
            await context.close();
        }
        console.log('ok', name);
    };
    const results = async (page) => {
        await page.locator('#data-list > li').first().waitFor();
        await page.waitForFunction(
            () => Math.abs(document.getElementById('main-container').getBoundingClientRect().top) < 2,
        );
        assert.equal(await page.locator('.builder-error, .builder-submit .field-hint').count(), 0);
        assert.match(page.url(), /q=v1\./);
    };
    try {
        await check('root word', '#!/search', async (page, press) => {
            await page.locator('.block-text').fill('غفر');
            await page.locator('.root-words-toggle input').click();
            await press('.primary-search');
            await page.getByText('ثم يبدأ البحث تلقائياً').waitFor();
            await results(page);
        });
        await check('root of a word that is not in the Quran', '#!/search', async (page, press) => {
            await page.locator('.block-text').fill('غفر');
            await page.locator('.root-words-toggle input').click();
            await page.locator('.root-block-words').waitFor();
            await page.locator('.block-text').fill('مدرسة');
            await press('.primary-search');
            await results(page);
        });
        await check('root of a word in a phrase', '#!/search', async (page, press) => {
            await page.locator('.block-text').fill('كل نفس');
            await page.locator('.root-word-chip').last().click();
            await press('.primary-search');
            await results(page);
            assert.equal(await page.locator('.root-word-chip.on').count(), 1);
        });
        if (questionsPageShown) await check('questions', '#!/questions', async (page, press) => {
            await page.locator('#questions-input').fill('كيف أدخل الجنة؟');
            await press('.questions-primary');
            await page.locator('#questions-response').waitFor();
            assert.equal(await page.locator('#questions-input').inputValue(), 'كيف أدخل الجنة؟');
        });
        await check('roots', '#!/roots', async (page, press) => {
            await page.locator('#roots-input').fill('علم');
            await press('.questions-primary');
            await page.locator('.roots-results').waitFor();
            await page.waitForURL(/w=/);
        });
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
