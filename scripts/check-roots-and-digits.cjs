// Usage: node scripts/check-roots-and-digits.cjs http://127.0.0.1:8780/quran/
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
    try {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            permissions: ['clipboard-read', 'clipboard-write'],
        });
        const page = await context.newPage();
        await openManualSearch(page);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));

        await page.goto(base + '#!/search');
        const ayah = page.locator('.reference-filters input[type=number]');
        for (const digits of ['255', '٢٥٥', '۲۵۵', '२५५', '２５５', '2٥5']) {
            await ayah.fill('');
            await ayah.pressSequentially(digits);
            assert.equal(await ayah.inputValue(), '255', digits);
        }
        for (const [text, expected] of [['٢٥٥', '255'], ['١٫٥', '1.5']]) {
            await ayah.fill('');
            await page.evaluate((value) => navigator.clipboard.writeText(value), text);
            await ayah.press('Control+v');
            assert.equal(await ayah.inputValue(), expected, 'pasted ' + text);
        }
        // An on-screen keyboard that composes each digit.
        const keyboard = await context.newCDPSession(page);
        await ayah.fill('');
        for (const text of '٢٥') {
            await keyboard.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
            await keyboard.send('Input.insertText', { text });
            await page.waitForTimeout(50);
        }
        assert.equal(await ayah.inputValue(), '25');
        await ayah.fill('');
        await ayah.pressSequentially('٢٥٥');
        await page.locator('.reference-filters select').selectOption({ label: 'البَقَرَة' });
        await page.locator('.block-text').first().fill('الله');
        await page.locator('.primary-search').click();
        await page.locator('#data-list .ayah-source a[href^="#!/surah?id=2&ayat=255&match="][href$="#ayah-255"]').waitFor();
        assert.equal(await page.locator('#data-list > li').count(), 1);

        await page.goto(base + '#!/statistics?id=٢');
        const range = page.locator('input[type=number]');
        await page.getByRole('button', { name: /أطوال/ }).first().click();
        await range.first().fill('');
        await range.first().pressSequentially('١٠');
        await range.last().fill('');
        await range.last().pressSequentially('۲۰');
        await page.getByRole('button', { name: 'تطبيق النطاق' }).click();
        await page.getByText('النطاق 10–20').first().waitFor();

        await page.goto(base + '#!/surah?id=१८');
        await page.locator('#surah h1').getByText('الكهْف').waitFor();
        if (await page.locator('.index-button').isVisible()) await page.locator('.index-button').click();
        await page.locator('#surah-search-title').fill('३६');
        assert.equal(await page.locator('#suwar-list a').getAttribute('href'), '#!/surah?id=36#surah');
        await page.keyboard.press('Escape');

        if (questionsPageShown) {
            await page.goto(base + '#!/questions');
            await page.locator('.questions-examples button').first().waitFor();
            for (const question of ['२:२५५', 'الآية ২৫৫ من سورة البقرة']) {
                await page.locator('#questions-input').fill(question);
                await page.locator('#questions-input').press('Enter');
                await page.locator('.questions-submitted').getByText(question, { exact: true }).waitFor();
                assert.equal(await page.locator('.questions-related a').getAttribute('href'), '#!/surah?id=2#ayah-255');
            }
        }

        await page.locator('#main-menu').getByRole('link', { name: 'البحث بالجذر', exact: true }).click();
        const word = page.locator('#roots-input');
        const show = page.getByRole('button', { name: 'اعرض الجذر', exact: true });
        await page.locator('.roots-page').waitFor();
        await word.fill('علم');
        await show.click();
        await page.locator('.roots-summary').waitFor();
        assert.equal(await page.locator('.roots-vowellings button').count(), 3);
        const whole = await page.locator('.roots-summary p').innerText();
        await page.locator('.roots-vowellings button').nth(1).click();
        // Angular redraws shortly after the click, so wait for the new state before reading it.
        await page.locator('.roots-vowellings button[aria-pressed=true]').waitFor();
        assert.equal(await page.locator('.roots-vowellings button').nth(1).getAttribute('aria-pressed'), 'true');
        assert.notEqual(await page.locator('.roots-summary p').innerText(), whole);
        await page.getByRole('button', { name: 'تحديد كل الصيغ' }).click();
        await page.locator('.roots-summary p').getByText(whole, { exact: true }).waitFor();
        const first = page.locator('.roots-forms input').first();
        await first.uncheck();
        await page.locator('.roots-lemma').first().locator('header input:not(:checked)').waitFor();
        await first.check();
        await page.locator('.roots-lemma').first().locator('header input:checked').waitFor();
        await page.getByRole('button', { name: 'إلغاء التحديد' }).click();
        await page.getByText('حدد صيغة واحدة على الأقل لعرض آياتها.').waitFor();

        await word.fill('مصنوعات'); // In neither the Quran nor the added words: the trained model answers.
        await show.click();
        await page.locator('.roots-note').waitFor();
        assert.match(await page.locator('.roots-summary h2').innerText(), /ص ن ع/);
        await page.goBack();
        await page.locator('.roots-summary h2').getByText('ع ل م').waitFor();
        assert.equal(await word.inputValue(), 'علم');

        await word.fill('غ ف ر');
        await show.click();
        await page.locator('.roots-summary h2').getByText('غ ف ر').waitFor();
        assert.match(await page.locator('.roots-summary p').innerText(), /234 موضعاً في 202 آية/);
        assert.equal(await page.locator('.roots-ayat figure').count(), 40);
        await page.locator('.roots-more').click();
        await page.locator('.roots-ayat figure').nth(79).waitFor();
        for (const width of [320, 390, 1280]) {
            await page.setViewportSize({ width, height: 844 });
            assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
                false,
                width + 'px overflow',
            );
        }
        if (process.env.ROOTS_SCREENSHOT) await page.screenshot({ path: process.env.ROOTS_SCREENSHOT });
        await page.locator('.roots-search-link').click();
        await page.locator('.results-summary').getByText(/234 موضعاً، ضمن 202 آية/).waitFor();
        assert.deepEqual(errors, []);
        console.log('Digits of every script and the roots page passed.');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
