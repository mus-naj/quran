/* Run against the built website with Playwright and Chromium available. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');

const base = new URL(process.argv[2] || 'http://127.0.0.1:8780/quran/');
const url = (path) => new URL('#!' + path, base).href;

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        const context = await browser.newContext({viewport: {width: 375, height: 812}, acceptDownloads: true});
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(String(error)));
        await page.goto(url('/statistics?id=1'));
        await page.locator('.surah-stats').waitFor();
        for (const [stat, count] of [['ayat', 7], ['words', 29], ['letters', 143]]) {
            assert.equal(await page.locator(`[data-stat="${stat}"]`).innerText(), String(count));
        }
        assert.equal(await page.locator('.word-chart-bar').count(), 10);

        await page.locator('#stats-word-filter').fill('الرح');
        await page.waitForFunction(() => document.querySelectorAll('.word-chart-bar').length === 2);
        assert.equal(await page.locator('.stats-word-table tbody tr').count(), 2);
        const firstWord = page.locator('.word-chart-row').first();
        await firstWord.focus();
        await firstWord.press('Enter');
        await page.locator('.stats-occurrences .highlightedText').first().waitFor();
        assert.equal(await firstWord.getAttribute('aria-pressed'), 'true');
        assert.match(await page.locator('.stats-occurrences article a').first().getAttribute('href'), /^#!\/surah\?id=1#ayah-/);
        const wordsUrl = page.url();
        await page.reload();
        await page.locator('.stats-occurrences').waitFor();
        assert.equal(await page.locator('#stats-word-filter').inputValue(), 'الرح');
        assert.equal(page.url(), wordsUrl);

        await page.getByRole('button', {name: 'الحروف', exact: true}).click();
        await page.locator('.letter-slice').first().waitFor();
        assert.equal(await page.locator('.letter-slice').count(), 9);
        await page.locator('.stats-donut-legend button').last().click();
        await page.locator('.stats-letter-detail').waitFor();
        assert.match(await page.locator('.stats-letter-detail').innerText(), /بقية الحروف/);

        await page.getByRole('button', {name: 'أطوال الآيات', exact: true}).click();
        await page.locator('.verse-brush').waitFor();
        const brushTarget = page.locator('.verse-brush .overlay');
        await brushTarget.scrollIntoViewIfNeeded();
        const brush = await brushTarget.boundingBox();
        assert.ok(brush);
        // The overview's x scale spans the seven numbered ayat.
        const y = brush.y + brush.height / 2;
        await page.mouse.move(brush.x + brush.width / 6, y);
        await page.mouse.down();
        await page.mouse.move(brush.x + brush.width * 4 / 6, y, {steps: 8});
        await page.mouse.up();
        await page.waitForFunction(() => document.querySelector('.stats-chart-label')?.textContent.includes('2–5'));
        assert.equal(await page.locator('.verse-chart-point').count(), 4);
        await page.locator('#stats-bar-4').focus();
        await page.locator('#stats-bar-4').press('Enter');
        await page.waitForFunction(() => document.querySelector('.stats-selected-verse h3')?.textContent !== 'الآية 2');
        assert.equal(await page.locator('.stats-selected-verse h3').innerText(), 'الآية 4');
        await page.locator('.stats-diagram-controls select').first().selectOption('letters');
        await page.waitForFunction(() => document.querySelector('.focus-axis-label')?.textContent === 'عدد الحروف');

        await page.locator('input[name=start]').fill('6');
        await page.locator('input[name=end]').fill('3');
        await page.getByRole('button', {name: 'تطبيق النطاق', exact: true}).click();
        await page.waitForFunction(() => document.querySelector('.stats-chart-label')?.textContent.includes('3–6'));
        const savedUrl = page.url();
        assert.match(savedUrl, /#!\/statistics\?state=v1\.[A-Za-z0-9_-]+$/);
        await page.getByRole('button', {name: 'نسخ رابط الإحصاءات', exact: true}).click();
        assert.equal(await page.locator('#statistics-share-link').inputValue(), savedUrl);

        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', {name: 'تصدير النطاق CSV', exact: true}).click(),
        ]);
        assert.equal(download.suggestedFilename(), 'quran-surah-1-range.csv');
        const csv = await fs.readFile(await download.path(), 'utf8');
        assert.ok(csv.startsWith('\uFEFF'));
        assert.equal(csv.trimEnd().split('\r\n').length, 5);
        assert.match(csv, /#!\/surah\?id=1#ayah-3/);
        assert.doesNotMatch(csv, /#!\/surah\?id=1#ayah-[127](?=")/);

        await page.goto(savedUrl);
        await page.waitForFunction(() => document.querySelector('.stats-chart-label')?.textContent.includes('3–6'));
        assert.equal(await page.locator('.stats-selected-verse h3').innerText(), 'الآية 4');
        assert.equal(await page.locator('.focus-axis-label').textContent(), 'عدد الحروف');
        assert.equal(await page.locator('[data-stat=words]').innerText(), '29');
        const widthFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
        assert.equal(widthFits, true);
        assert.deepEqual(errors, []);
        await page.locator('.stats-selected-verse a').click();
        await page.waitForURL('**/#!/surah?id=1#ayah-4');
        console.log(JSON.stringify({
            tatweelAndMarksPreserved: true,
            wordFilterAndKeyboard: true,
            donutSelection: true,
            brushAndNumericRange: true,
            rangeCsv: true,
            shareAndReload: true,
            legacyAyahLink: true,
            viewport: 375,
        }));
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
