// Usage: node scripts/check-surah-topics.cjs http://127.0.0.1:8780/quran/ [screenshot folder]
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const base = new URL(process.argv[2] || 'http://127.0.0.1:8780/quran/');
const shots = process.argv[3];
const url = (route) => new URL('#!' + route, base).href;

async function check(browser, width) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const shot = async (name) => shots && page.screenshot({ path: path.join(shots, `${name}-${width}.png`), fullPage: true });
    const heading = page.locator('.stats-topic-ayat h3');
    const showsAyat = (text) => page.waitForFunction((expected) =>
        document.querySelector('.stats-topic-ayat h3')?.textContent.trim() === expected, text, { timeout: 5000 });
    const row = (title) => page.locator('.stats-topic-row').filter({ has: page.getByText(title, { exact: true }) });

    await page.goto(url('/statistics?id=3'));
    await page.getByRole('button', { name: 'المواضيع', exact: true }).click();
    await heading.waitFor();
    await showsAyat('200 من 200 آية');
    assert.equal(await page.locator('.stats-topic-ayat article').count(), 10);
    assert.ok(await page.locator('.stats-topic-ayat article').first().locator('.stats-topic-chip').count());
    await shot('all');

    await page.locator('#stats-topic-search').fill('غزوة احد');
    await row('غزوة أحد').click();
    await showsAyat('20 من 200 آية');
    assert.match(await page.locator('.stats-topic-ayat article a').first().getAttribute('href'), /id=3#ayah-121$/);
    const reference = page.locator('.stats-topic-tafsir').first();
    await reference.locator('summary').click();
    await reference.getByText('غزوة').first().waitFor();
    await shot('one-topic');

    // Choose a second topic from an ayah itself, then require both.
    await page.locator('.stats-topic-ayat article .stats-topic-chip:not(.on)').first().click();
    await page.locator('#stats-topic-mode').waitFor();
    const any = parseInt(await heading.innerText(), 10);
    await page.locator('#stats-topic-mode').selectOption({ label: 'كل المواضيع المختارة معاً' });
    await page.waitForFunction((before) => parseInt(document.querySelector('.stats-topic-ayat h3').textContent, 10) < before, any);
    const all = parseInt(await heading.innerText(), 10);
    assert.ok(any >= 20 && all >= 1 && all <= 20 && all < any, `${any} ${all}`);

    const saved = page.url();
    await page.goto('about:blank');
    await page.goto(saved);
    await heading.waitFor();
    assert.equal(parseInt(await heading.innerText(), 10), all);
    assert.equal(await page.locator('.stats-topic-selection .stats-topic-chip').count(), 2);

    const [download] = await Promise.all([
        page.waitForEvent('download'), page.getByRole('button', { name: 'تصدير هذه الآيات CSV' }).click(),
    ]);
    const csv = await fs.readFile(await download.path(), 'utf8');
    assert.equal(csv.trimEnd().split('\r\n').length, all + 1);
    assert.match(csv, /غزوة أحد/);

    await page.getByRole('button', { name: 'إلغاء التصفية' }).click();
    await showsAyat('200 من 200 آية');
    await page.locator('#stats-topic-chapter').selectOption({ index: 1 });
    await page.waitForFunction(() => parseInt(document.querySelector('.stats-topic-ayat h3').textContent, 10) < 200);
    await page.locator('#stats-surah').selectOption({ index: 82 });
    await row('البيع والدين والكيل وحفظ المال').waitFor();
    await showsAyat('36 من 36 آية');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The page is wider than the screen');
    assert.deepEqual(errors, []);
    await context.close();
}

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        await Promise.all([check(browser, 1200), check(browser, 375)]);
        console.log('Topics of the ayat: filter, link, export and phone width work.');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
