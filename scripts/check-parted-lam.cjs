// «فما» then «للذين» finds «فَمَالِ الَّذِينَ» (70:36): from the search box, and from the saved link.
// Usage: node scripts/check-parted-lam.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const shot = process.env.PARTED_LAM_SCREENSHOT;

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of [1280, 390]) {
            const page = await browser.newPage({ viewport: { width, height: 900 } });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const check = async (target) => {
                await target.locator('#data-list > li').first().waitFor();
                assert.equal(await target.locator('#data-list > li').count(), 1);
                assert.equal(await target.locator('#data-list .highlightedText').first().innerText(), 'فَمَالِ الَّذِينَ');
            };
            await page.goto(base + '#!/search');
            await page.locator('#assistant-request').fill('ابحث عن كلمة «فما» كاملة تتبعها كلمة «للذين»');
            await page.locator('.assistant-search').click();
            await check(page);
            if (shot && width === 1280) await page.screenshot({ path: shot });
            const linked = await browser.newPage({ viewport: { width, height: 900 } });
            await linked.goto(page.url());
            await check(linked);
            assert.deepEqual(errors, []);
            console.log(width + 'px: 70:36');
        }
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
