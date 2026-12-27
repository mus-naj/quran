// A sign that ends its ayah, followed by a word of the next ayah. Usage: node scripts/check-sajda-next-word.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of [390, 1280]) {
            for (const [request, count] of [
                ['ابحث عن علامة السجدة تتبعها كلمة غير محددة', 12],
                ['اجمع ٣ كلمات بعد علامة السجدة', 12],
                ['ابحث عن السكتة تتبعها كلمة غير محددة', 5],
            ]) {
                const page = await browser.newPage({ viewport: { width, height: 900 } });
                page.setDefaultTimeout(10000);
                const errors = [];
                page.on('pageerror', (error) => errors.push(error.message));
                await page.goto(base + '#!/search');
                await page.locator('#assistant-request').fill(request);
                await page.locator('#assistant-check[data-state=supported]').waitFor();
                await page.keyboard.press('Escape');
                await page.locator('.assistant-search').click();
                const results = page.locator('#data-list > li');
                await results.first().waitFor();
                assert.equal(await results.count(), count, request);
                if (process.env.SAJDA_SCREENSHOT && request.includes('السجدة تتبعها')) {
                    await results.first().scrollIntoViewIfNeeded();
                    await page.screenshot({ path: process.env.SAJDA_SCREENSHOT + '-' + width + '.png' });
                }
                // The link opens the same results.
                await page.reload();
                await results.first().waitFor();
                assert.equal(await results.count(), count, request);
                assert.deepEqual(errors, []);
                await page.close();
            }
        }
        console.log('Words after a sign that ends its ayah: passed');
    } finally {
        await browser.close();
    }
})();
