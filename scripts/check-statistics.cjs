// The parts of the statistics page that compare a surah with the Quran: highlights, words, roots, phrases, all surahs.
// Usage: node scripts/check-statistics.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const shots = process.env.STATISTICS_SCREENSHOTS;

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const check = async (width) => {
        const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const tab = (name) => page.locator('.stats-tabs').getByRole('button', { name, exact: true }).click();
        const text = (selector) => page.locator(selector).first().innerText();
        const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page is too wide');
        const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}-${width}.png` });

        await page.goto(base + '#!/statistics?id=12');
        await page.locator('.stats-highlights').waitFor();
        assert.match(await text('.stats-highlights'), /ترتيبها 11 من 114/);
        assert.match(await text('.stats-highlights'), /يوسف 20 من 21/);
        await page.locator('.stats-highlights').scrollIntoViewIfNeeded();
        await shot('highlights');
        await fits();

        // A highlighted word opens its ayat; its count in the Quran is the count of the search it links to.
        await page.locator('.stats-highlights').getByRole('button', { name: /مواضع الكلمة يوسف/ }).click();
        await page.locator('.stats-elsewhere').waitFor();
        assert.match(await text('.stats-elsewhere'), /وردت 21 مرة في سورتين/);
        assert.match(await text('.stats-elsewhere'), /غَافِر 1/);
        assert.equal(await page.locator('.stats-occurrences article').count(), 10);
        const search = await context.newPage();
        await search.goto(base + (await page.locator('.stats-elsewhere a').first().getAttribute('href')));
        await search.locator('#data-list > li').first().waitFor();
        assert.match(await search.locator('body').innerText(), /في 21 موضعاً/);
        await search.close();
        await page.locator('.stats-elsewhere p + p a').first().click();
        await page.waitForFunction(() => document.querySelector('#stats-surah-title').textContent.includes('غَافِر'));
        assert.match(await text('#stats-occurrences-title'), /يوسف/);
        await page.goBack();
        await page.waitForFunction(() => document.querySelector('#stats-surah-title').textContent.includes('يُوسُف'));

        // Particles are hidden at first, and shown again in links from before they could be hidden.
        assert.equal(await page.locator('#stats-common').isChecked(), true);
        assert.equal(await text('.stats-word-table .stats-word-button'), 'قال');
        await page.locator('#stats-exclusive').check();
        await page.waitForFunction(() => document.querySelector('.stats-word-table .stats-word-button').textContent.includes('أبانا'));
        await page.reload();
        await page.waitForFunction(() => document.querySelector('.stats-word-table .stats-word-button')?.textContent.includes('أبانا'));
        assert.equal(await page.locator('#stats-exclusive').isChecked(), true);

        await tab('الجذور');
        await page.locator('#stats-root-sort').selectOption('distinctive');
        await page.locator('#stats-root-filter').fill('سجن');
        await page.waitForFunction(() => document.querySelectorAll('#stats-roots tbody tr').length === 1);
        await page.locator('#stats-roots .stats-word-button').click();
        await page.locator('#stats-root-title').waitFor();
        assert.match(await text('#stats-roots .stats-occurrences'), /ورد 9 مرات في 9 آيات من السورة، و12 مرة في القرآن كله/);
        await shot('roots');
        await fits();
        await page.reload();
        await page.locator('#stats-root-title').waitFor();
        const roots = await context.newPage();
        await roots.goto(base + (await page.locator('#stats-roots .stats-occurrences > p > a').getAttribute('href')));
        await roots.getByText('س ج ن').first().waitFor();
        await roots.close();

        await page.locator('#stats-surah').selectOption({ index: 54 });
        await tab('العبارات المتكررة');
        await page.locator('#stats-phrases .stats-word-button').first().click();
        assert.match(await text('#stats-phrases .stats-occurrences'), /وردت 31 مرة في 31 آية من السورة، و31 مرة في القرآن كله/);
        await shot('phrases');
        await fits();
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'تصدير العبارات CSV' }).click(),
        ]);
        assert.equal((await fs.readFile(await download.path(), 'utf8')).trimEnd().split('\r\n').length, 3);

        await tab('مقارنة السور');
        const names = page.locator('.stats-surah-table .stats-word-button');
        assert.equal(await names.count(), 114);
        assert.match(await names.first().innerText(), /البَقَرَة/);
        assert.match(await text('.stats-totals'), /6,236 آية\s+77,797 كلمة/);
        await page.locator('#stats-surah-sort').selectOption('revelation');
        await page.waitForFunction(() => document.querySelector('.stats-surah-table .stats-word-button').textContent.includes('96.'));
        await page.locator('#stats-surah-place').selectOption('مَدنيَّة');
        await page.waitForFunction(() => document.querySelectorAll('.stats-surah-table .stats-word-button').length === 28);
        await shot('surahs');
        await fits();
        await names.first().click();
        await page.waitForFunction(() => document.querySelector('#stats-surah-title').textContent.includes('البَقَرَة'));
        await page.getByRole('button', { name: 'السورة التالية' }).click();
        await page.waitForFunction(() => document.querySelector('#stats-surah-title').textContent.includes('عِمرَان'));
        assert.deepEqual(errors, []);
        console.log(width + 'px: ok');
    };
    try {
        await Promise.all([1280, 390].map(check));
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
