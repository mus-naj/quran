// The assistant's root choice with the published model. Usage: node scripts/check-assistant-roots.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const openManualSearch = require('./open-manual-search.cjs');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';

// Request, the words widened to roots, and the type of each part searched for. No types: the assistant asks for clarification.
const cases = [
    ['ابحث عن كلمات من جذر «رحم»', ['رحم'], ['root']],
    ['ابحث عن جذر ر ح م', ['رحم'], ['root']],
    ['ابحث عن الصبر ومشتقاته', ['الصبر'], ['root']],
    ['ابحث عن «إن الله غفور» ومشتقاتها', ['غفور'], ['text']],
    ['اجمع ٢ كلمات بعد «صبر» ومشتقاتها', ['صبر'], ['context']],
    ['أريد أحد الجذرين «علم» أو «عمل»', ['علم', 'عمل'], ['alternatives']],
    ['ابحث عن «الله» ثم «غفور» ومشتقاتها بينهما من ١ إلى ٣ كلمات', ['غفور'], ['between']],
    ['ابحث عن «علم» واستبعد الآيات التي تحتوي جذر «كفر»', ['كفر'], ['text', 'exclude']],
    ['ابحث عن كلمات من جذر «رحم»، في بداية الآية فقط', ['رحم'], ['root']],
    ['ابحث عن نص «الاستغفار»', ['الاستغفار'], ['root']],
    ['ابحث عن نص «رحمة»', [], ['text']],
    ['ابحث عن نص «الاستغفار» دون مشتقاته', [], ['text']],
    ['ما جذر هذه الكلمة', [], null],
];

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await openManualSearch(page);
        await page.goto(base + '#!/search');
        await page.locator('.assistant-more > summary').click();
        await page.locator('.assistant-model > summary').click();
        await page.locator('.assistant-enable input[type=checkbox]').check();
        await page.getByRole('button', { name: 'تنزيل وتشغيل المساعد', exact: true }).click();
        await page.getByRole('button', { name: 'إيقاف المساعد' }).waitFor({ timeout: 300000 });

        const ask = async (request) => {
            await page.locator('#assistant-request').fill(request);
            await page.evaluate(() => { window.__before = location.href; });
            await page.locator('.assistant-search').click();
            await page.waitForFunction(() => {
                const status = document.querySelector('.assistant-status').textContent;
                return !document.querySelector('.assistant-search').textContent.includes('جار') && !/جار/.test(status)
                    && (/\S/.test(status) || document.querySelector('.assistant-choice') || location.href !== window.__before);
            }, null, { timeout: 60000 });
        };
        const words = async () => (await page.locator('.assistant-roots li').allTextContents())
            .map((text) => /جذر «([^»]+)»/.exec(text)[1]);
        const parts = () => page.locator('.query-builder .block-type').evaluateAll((selects) => selects.map((select) => select.value));
        const failures = [];
        for (const [request, roots, types] of cases) {
            await ask(request);
            const message = (await page.locator('.assistant-status').textContent()).trim();
            const found = message ? { message } : { roots: await words(), parts: await parts() };
            console.log(request, JSON.stringify(found));
            if (types ? JSON.stringify(found) !== JSON.stringify({ roots, parts: types }) : !message) failures.push(request);
        }
        assert.deepEqual(failures, []);

        // The user has the last word: switch to the text as typed and back.
        await ask('ابحث عن «إن الله غفور» ومشتقاتها');
        await page.locator('.assistant-root-toggle').click();
        await page.locator('.assistant-roots').waitFor({ state: 'detached' });
        await page.locator('.assistant-root-toggle').click();
        await page.locator('.assistant-roots').waitFor();
        assert.deepEqual(await words(), ['غفور']);
        if (process.env.ASSISTANT_SCREENSHOT)
            await page.locator('.search-assistant').screenshot({ path: process.env.ASSISTANT_SCREENSHOT });

        // The results are the ayat of the whole root.
        const search = async () => {
            await page.locator('#data-list > li').first().waitFor();
            return (await page.locator('#data-list > li').allInnerTexts()).join('\n');
        };
        const text = await search();
        assert.match(text.replace(/[\u064B-\u0652\u0670]/g, ''), /إن الله يغفر/);
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'overflow at ' + width);
        }
        assert.deepEqual(errors, []);
        console.log('Assistant roots: ' + cases.length + ' requests passed');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
