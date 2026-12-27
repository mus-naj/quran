// «كلمات متقاربة»: the search box, the offer after a plain search, and the part of the manual search.
// Usage: node scripts/check-related-words.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const openManualSearch = require('./open-manual-search.cjs');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const shots = process.env.RELATED_SCREENSHOT;

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        await Promise.all([1280, 390, 320].map(async (width) => {
            const page = await browser.newPage({ viewport: { width, height: 900 } });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const count = async () => Number(/(\d+) آية/.exec(await page.locator('.results-summary').innerText())[1]);
            const related = page.locator('.assistant-related');
            const summaryChanges = (before) => page.waitForFunction((old) => {
                const found = /(\d+) آية/.exec(document.querySelector('.results-summary')?.textContent || '');
                return found && Number(found[1]) !== old;
            }, before);

            // A plain word first; its related words are one press away.
            await page.goto(base + '#!/search');
            await page.locator('#assistant-request').fill('الماء');
            await page.getByText('ابحث عن كلمات متقاربة مع «الماء»').first().waitFor();
            await page.locator('.assistant-search').click();
            await page.locator('#data-list > li').first().waitFor();
            const plain = await count();
            await page.locator('.assistant-related-search').click();
            await related.waitFor();
            assert.match(await related.innerText(), /بَحْر، نَهَر/);
            await summaryChanges(plain);
            const water = await count();
            assert.ok(water > plain);
            if (shots) await page.screenshot({ path: shots + '-' + width + '-box.png' });
            if (shots) {
                await page.locator('#data-list').scrollIntoViewIfNeeded();
                await page.locator('.results-summary').evaluate((element) => element.scrollIntoView());
                await page.screenshot({ path: shots + '-' + width + '-results.png' });
            }

            // Another meaning of the word.
            await related.getByRole('button', { name: 'الشراب' }).click();
            await summaryChanges(water);
            assert.match(await related.innerText(), /لَبَن/);

            // A word without related words says so.
            await page.locator('#assistant-request').fill('ابحث عن كلمات متقاربة مع «كمبيوتر»');
            await page.locator('.assistant-search').click();
            await page.locator('.assistant-status').getByText('لا توجد لدي كلمات متقاربة').waitFor();
            await page.close();

            // The part of the manual search, its words, and its link.
            const manual = await browser.newPage({ viewport: { width, height: 900 } });
            manual.on('pageerror', (error) => errors.push(error.message));
            await openManualSearch(manual);
            await manual.goto(base + '#!/search');
            await manual.locator('.block-text').fill('التراب');
            await manual.getByRole('button', { name: 'ابحث بكلمات متقاربة المعنى' }).click();
            const words = manual.locator('.related-block .root-block-lemmas li');
            await words.first().waitFor();
            assert.equal(await manual.locator('.related-block .block-text').inputValue(), 'التراب');
            assert.ok((await words.allInnerTexts()).some((text) => text.includes('طِين')));
            await manual.getByRole('button', { name: 'إلغاء التحديد' }).click();
            await manual.locator('.primary-search').click();
            await manual.locator('.builder-error').getByText('اختر كلمة واحدة').waitFor();
            await words.filter({ hasText: 'طِين' }).locator('input').check();
            await words.filter({ hasText: 'تُراب' }).locator('input').check();
            if (shots) await manual.locator('.query-builder').screenshot({ path: shots + '-' + width + '-part.png' });
            await manual.locator('.primary-search').click();
            await manual.locator('#data-list > li').first().waitFor();
            const summary = await manual.locator('.results-summary').innerText();
            await manual.reload();
            await words.first().waitFor();
            await manual.locator('#data-list > li').first().waitFor();
            assert.equal(await manual.locator('.results-summary').innerText(), summary);
            assert.equal(await words.locator('input:checked').count(), 2);
            assert.equal(await manual.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, width + 'px overflow');
            assert.deepEqual(errors, []);
            console.log('ok ' + width + 'px: ' + plain + ' ayat, ' + water + ' with related words');
            await manual.close();
        }));
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
