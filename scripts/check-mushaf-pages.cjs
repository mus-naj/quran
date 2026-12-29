// The reader by mushaf page, and links that mark the ayat found by a search.
// Usage: node scripts/check-mushaf-pages.cjs http://127.0.0.1:8780/quran/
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
            const cards = page.locator('.mushaf-page');
            const marked = () => page.locator('.ayah.selected').evaluateAll((all) => all.map((item) => item.id));
            const inView = async (id) => {
                await page.waitForFunction((target) => {
                    const box = document.getElementById(target)?.getBoundingClientRect();
                    return box && box.top >= 0 && box.top < innerHeight;
                }, id);
            };
            const fits = async () =>
                assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');

            // A surah is split at its real pages, each with its number.
            await page.goto(base + '#!/surah?id=2');
            await cards.first().waitFor();
            assert.equal(await cards.count(), 48);
            assert.match(await cards.first().locator('footer').innerText(), /^صفحة 2$/);
            assert.equal(await page.locator('.ayah').count(), 286);
            assert.deepEqual(await marked(), []);
            await fits();

            // The highlight of an ayah starts at its own first word, never on the line before,
            // wherever the lines break; and a space still parts it from the ayah before.
            await page.goto(base + '#!/surah?id=28');
            await page.locator('#ayah-88').waitFor();
            for (let step = 0; step < 40; step++) {
                await page.setViewportSize({ width: width - step * 2, height: 900 });
                const stray = await page.locator('.ayah').evaluateAll((all) =>
                    all.filter((item) => item.getClientRects()[0].width < 1).map((item) => item.id));
                assert.deepEqual(stray, [], 'pieces of ayat on the line before at width ' + (width - step * 2));
            }
            await page.setViewportSize({ width, height: 900 });
            const gap = await page.evaluate(() =>
                document.getElementById('ayah-1').getBoundingClientRect().left -
                document.getElementById('ayah-2').getClientRects()[0].right);
            assert.ok(gap > 2, 'a space between two ayat');

            // A link marks its ayat and opens at the first one.
            await page.goto(base + '#!/surah?id=2&ayat=255,285-286');
            await inView('ayah-255');
            assert.deepEqual(await marked(), ['ayah-255', 'ayah-285', 'ayah-286']);
            await page.locator('.selected-ayat button', { hasText: '286' }).click();
            await inView('ayah-286');
            await fits();
            await page.getByRole('link', { name: 'إلغاء التحديد' }).click();
            await page.locator('.ayah.selected').first().waitFor({ state: 'detached' });

            // Links shared before still open at their ayah, which is now marked.
            await page.goto(base + '#!/surah?id=36#ayah-58');
            await inView('ayah-58');
            assert.deepEqual(await marked(), ['ayah-58']);

            // A found ayah looks different from the others, also from one under the pointer.
            await page.goto(base + '#!/surah?id=2&ayat=255');
            await inView('ayah-255');
            const background = (id) => page.locator('#' + id).evaluate((ayah) => getComputedStyle(ayah).backgroundColor);
            await page.mouse.move(0, 0);
            const found = await background('ayah-255');
            await page.locator('#ayah-255 .link').hover();
            const foundUnderPointer = await background('ayah-255');
            await page.locator('#ayah-256 .link').hover();
            assert.equal(new Set([found, foundUnderPointer, await background('ayah-256'), await background('ayah-257')]).size, 4);

            // One page shows every ayah on it, also of several surahs.
            await page.goto(base + '#!/surah?page=٦٠٤&ayat=113:1,114:6');
            await inView('ayah-113-1');
            assert.equal(await cards.count(), 1);
            assert.equal(await page.locator('.ayah').count(), 15);
            assert.equal(await page.locator('.basmala').count(), 3);
            assert.deepEqual(await marked(), ['ayah-113-1', 'ayah-114-6']);
            await fits();
            await page.getByRole('link', { name: '→ صفحة 603' }).first().click();
            await page.locator('#ayah-109-1').waitFor();
            await page.locator('#mushaf-page-number').fill('٤٢');
            await page.getByRole('button', { name: 'افتح الصفحة' }).click();
            await page.locator('#ayah-2-255').waitFor();
            await page.locator('#mushaf-page-number').fill('605');
            await page.getByRole('button', { name: 'افتح الصفحة' }).click();
            await page.locator('#mushaf-page-error', { hasText: '604' }).waitFor();
            await page.goto(base + '#!/surah?page=700');
            await page.getByText('لم نجد صفحة بهذا الرقم.').waitFor();

            // Search results open the reader with the found ayat marked.
            await page.goto(base + '#!/search');
            await page.locator('.block-text').first().fill('كرسيه');
            await page.locator('.primary-search').click();
            const source = page.locator('#data-list .ayah-source').first();
            await source.waitFor();
            assert.equal((await source.locator('.mushaf-page-link').innerText()).trim(), 'صفحة 42');
            await source.locator('.mushaf-page-link').click();
            await inView('ayah-2-255');
            assert.deepEqual(await marked(), ['ayah-2-255']);
            await page.goBack();
            await page.locator('.block-text').first().fill('الصيام');
            await page.locator('.primary-search').click();
            await page.locator('#data-list a[href*="ayah-187"]').click();
            await inView('ayah-187');
            assert.deepEqual(await marked(), ['ayah-183', 'ayah-187']);

            assert.deepEqual(errors, []);
            await page.close();
        }
        console.log('Mushaf pages checks passed.');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
