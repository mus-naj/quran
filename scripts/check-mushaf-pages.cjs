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
            const page = await browser.newPage({ viewport: { width, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
            await openManualSearch(page);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const cards = page.locator('.mushaf-page');
            const found = () => page.locator('.ayah.found').evaluateAll((all) => all.map((item) => item.id));
            const chosen = () => page.locator('.ayah.chosen').evaluateAll((all) => all.map((item) => item.id));
            const matched = (id) => page.locator('#' + id + ' mark').allInnerTexts();
            const inView = async (id) => {
                await page.waitForFunction((target) => {
                    const box = document.getElementById(target)?.getBoundingClientRect();
                    return box && box.top >= 0 && box.top < innerHeight;
                }, id);
            };
            const fits = async () =>
                assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');

            // The index is a drawer where there is no room beside the text.
            const openIndex = async () => {
                const button = page.locator('.index-button');
                if (await button.isVisible()) await button.click();
            };
            const goTo = async (text) => {
                await openIndex();
                await page.locator('#surah-search-title').fill(text);
                await page.keyboard.press('Enter');
            };
            const openTools = async () => {
                const button = page.locator('.tools-button');
                if (await button.isVisible() && await button.getAttribute('aria-expanded') !== 'true') await button.click();
            };

            // A surah is split at its real pages, each with its number.
            await page.goto(base + '#!/surah?id=2');
            await cards.first().waitFor();
            assert.equal(await cards.count(), 48);
            assert.match(await cards.first().locator('footer').innerText(), /^2$/);
            assert.equal(await page.locator('.ayah').count(), 286);
            assert.deepEqual(await found(), []);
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
            assert.deepEqual(await found(), ['ayah-255', 'ayah-285', 'ayah-286']);
            await page.locator('.found-ayat button', { hasText: '286' }).click();
            await inView('ayah-286');
            await fits();
            await page.getByRole('button', { name: 'إخفاء علامات البحث' }).click();
            await page.locator('.ayah.found').first().waitFor({ state: 'detached' });

            // Links shared before still open at their ayah, which counts as chosen, not as found.
            await page.goto(base + '#!/surah?id=36#ayah-58');
            await inView('ayah-58');
            assert.deepEqual([await found(), await chosen()], [[], ['ayah-58']]);

            // Found, chosen and plain ayat have different looks, also under the pointer; a link without the matched
            // words still opens. Choosing an ayah moves nothing and keeps the found ones.
            await page.goto(base + '#!/surah?id=2&ayat=255');
            await inView('ayah-255');
            await page.evaluate(() => document.fonts.ready);
            await page.waitForTimeout(300);
            const background = (id) => page.locator('#' + id).evaluate((ayah) => getComputedStyle(ayah).backgroundColor);
            const before = await page.evaluate(() => scrollY);
            // Not Playwright's click, which scrolls to its target itself.
            await page.locator('#ayah-256 .link').evaluate((link) => link.click());
            await page.locator('#ayah-256.chosen').waitFor();
            assert.equal(await page.evaluate(() => scrollY), before, 'the text stays in place');
            assert.deepEqual([await found(), await chosen()], [['ayah-255'], ['ayah-256']]);
            await page.mouse.move(0, 0);
            const looks = [await background('ayah-255'), await background('ayah-256'), await background('ayah-257')];
            for (const id of ['ayah-255', 'ayah-256', 'ayah-257']) {
                await page.locator('#' + id + ' .link').hover();
                looks.push(await background(id));
            }
            assert.equal(new Set(looks).size, 6, looks.join(' '));

            // Several ayat can be chosen, copied together and shared; the address keeps them.
            await page.locator('#ayah-254 .link').click();
            await page.locator('#ayah-254.chosen').waitFor();
            await page.getByRole('button', { name: 'نسخ الآيات' }).click();
            await page.getByText('نُسخت الآيات').waitFor();
            const copied = await page.evaluate(() => navigator.clipboard.readText());
            assert.match(copied, /^﴿يَا أَيُّهَا[^\n]* \[البَقَرَة: 254\]\n﴿لَا إِكْرَاهَ[^\n]* \[البَقَرَة: 256\]$/);
            await page.getByRole('button', { name: 'نسخ الرابط' }).click();
            await page.getByText('نُسخ الرابط').waitFor();
            const shared = await page.evaluate(() => navigator.clipboard.readText());
            assert.ok(shared.endsWith('#!/surah?id=2&mark=254,256'), shared);
            await page.reload();
            await page.locator('#ayah-254.chosen').waitFor();
            assert.deepEqual([await found(), await chosen()], [['ayah-255'], ['ayah-254', 'ayah-256']]);
            await page.getByRole('button', { name: 'إلغاء التحديد' }).click();
            await page.locator('.ayah-actions').waitFor({ state: 'detached' });
            assert.deepEqual([await found(), await chosen()], [['ayah-255'], []]);
            await page.goto(shared);
            await inView('ayah-254');
            assert.deepEqual([await found(), await chosen()], [[], ['ayah-254', 'ayah-256']]);

            // The same place in the other view, and back.
            await openTools();
            await page.locator('.view-link').click();
            await page.locator('#ayah-2-254.chosen').waitFor();
            await openTools();
            await page.locator('.view-link').click();
            await inView('page-42');

            // Font size and night reading last, and the reader offers the last place.
            await page.goto(base + '#!/surah?id=18#surah');
            await page.locator('#ayah-110').waitFor();
            const size = () => page.locator('.mushaf-page').first().evaluate((item) => parseFloat(getComputedStyle(item).fontSize));
            const normal = await size();
            await openTools();
            await page.getByRole('button', { name: 'تكبير الخط' }).click();
            await page.getByRole('button', { name: 'الوضع الليلي' }).click();
            assert.ok(await size() > normal);
            await page.locator('#page-296').evaluate((item) => item.scrollIntoView());
            await page.locator('.place', { hasText: 'صفحة 296' }).waitFor();
            await fits();
            await page.goto(base + '#!/surah');
            await page.reload();
            await page.locator('body.night-reading').waitFor();
            assert.ok(await size() > normal);
            await page.locator('.resume').click();
            await page.locator('#page-296').waitFor();
            await page.locator('.place', { hasText: 'صفحة 296' }).waitFor();
            await page.goto(base + '#!/search');
            await page.locator('body:not(.night-reading)').waitFor();
            await page.evaluate(() => localStorage.clear());

            // One page shows every ayah on it, also of several surahs.
            await page.goto(base + '#!/surah?page=٦٠٤&ayat=113:1,114:6');
            await inView('ayah-113-1');
            assert.equal(await cards.count(), 1);
            assert.equal(await page.locator('.ayah').count(), 15);
            assert.equal(await page.locator('.basmala').count(), 3);
            assert.deepEqual(await found(), ['ayah-113-1', 'ayah-114-6']);
            await fits();
            await page.getByRole('link', { name: '→ صفحة 603' }).first().click();
            await page.locator('#ayah-109-1').waitFor();
            await page.keyboard.press('ArrowLeft');
            await page.locator('#ayah-112-1').waitFor();
            await goTo('صفحة ٤٢');
            await page.locator('#ayah-2-255').waitFor();
            await openIndex();
            await page.locator('#surah-search-title').fill('صفحة 605');
            await page.locator('#suwar-list-container [role=status]', { hasText: '604' }).waitFor();
            await page.keyboard.press('Escape');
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
            assert.deepEqual(await found(), ['ayah-2-255']);
            assert.deepEqual([await matched('ayah-2-255'), await chosen()], [['كُرْسِيُّهُ'], []]);
            await page.goBack();
            await page.locator('.block-text').first().fill('الصيام');
            await page.locator('.primary-search').click();
            await page.locator('#data-list a[href*="ayah-187"]').click();
            await inView('ayah-187');
            assert.deepEqual(await found(), ['ayah-183', 'ayah-187']);
            assert.deepEqual([await matched('ayah-183'), await matched('ayah-187')], [['الصِّيَامُ'], ['الصِّيَامِ', 'الصِّيَامَ']]);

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
