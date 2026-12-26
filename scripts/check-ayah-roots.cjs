// «آية تجمع جذور كلمتين أو أكثر»: ayat that have a word of every root.
// Usage: node scripts/check-ayah-roots.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const openManualSearch = require('./open-manual-search.cjs');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of [1280, 390, 320]) {
            const page = await browser.newPage({ viewport: { width, height: 900 } });
            await openManualSearch(page);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.goto(base + '#!/search');
            const fields = page.locator('.all-roots .block-text');
            const search = page.locator('.primary-search');
            const ayat = page.locator('.results-summary');

            // The word typed first becomes the first root; one press on search is enough.
            await page.locator('.block-text').fill('مغفرة');
            await page.getByRole('button', { name: 'ابحث عن آية تجمع جذرين أو أكثر' }).click();
            await fields.nth(1).waitFor();
            assert.equal(await fields.count(), 2);
            assert.equal(await fields.first().inputValue(), 'مغفرة');
            await search.click();
            await page.locator('.builder-error').getByText('الكلمة 2 من الجزء 1').waitFor();
            await fields.nth(1).fill('ر ح م');
            await page.locator('.all-roots .root-block-words').nth(1).waitFor();
            if (process.env.AYAH_ROOTS_SCREENSHOT)
                await page.locator('.query-builder').screenshot({ path: process.env.AYAH_ROOTS_SCREENSHOT + '-' + width + '-form.png' });
            await search.click();
            await page.locator('#data-list > li').first().waitFor();
            const two = Number(/(\d+) آية/.exec(await ayat.innerText())[1]);
            assert.ok(two > 0);
            for (const verse of await page.locator('#data-list > li').all())
                assert.ok((await verse.locator('.highlightedText').count()) >= 2);
            if (process.env.AYAH_ROOTS_SCREENSHOT)
                await page.screenshot({ path: process.env.AYAH_ROOTS_SCREENSHOT + '-' + width + '-results.png' });

            // A third word, a word that is not in the Quran (the model names its root), then removal.
            await page.getByRole('button', { name: 'إضافة كلمة أخرى' }).click();
            await fields.nth(2).fill('مصنوعات');
            await search.click();
            await page.waitForFunction((count) => {
                const text = document.querySelector('.results-summary')?.textContent || '';
                return !new RegExp('(^|\\D)' + count + ' آية').test(text) || document.querySelector('.builder-error');
            }, two);
            assert.deepEqual(await page.locator('.builder-error').allInnerTexts(), []);
            await page.getByRole('button', { name: 'حذف الكلمة 3' }).click();
            await page.getByRole('button', { name: 'حذف الكلمة 1' }).waitFor({ state: 'detached' });
            await search.click();
            await ayat.getByText(two + ' آية').waitFor();

            // The link restores the same search.
            await page.reload();
            await ayat.getByText(two + ' آية').waitFor();
            await page.locator('.all-roots .root-block-words').nth(1).waitFor();
            assert.deepEqual(await fields.evaluateAll((inputs) => inputs.map((input) => input.value)), ['مغفرة', 'ر ح م']);
            assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
                false,
                width + 'px overflow',
            );
            assert.deepEqual(errors, []);
            console.log('ok ' + width + 'px, ' + two + ' ayat');
            await page.close();
        }
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
