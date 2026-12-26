// Autocomplete of the search assistant, without its model. Usage: node scripts/check-assistant-completions.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of [320, 390, 1280]) {
            const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 800 });
            const errors = [];
            const models = [];
            page.on('pageerror', (error) => errors.push(error.message));
            page.on('request', (request) => {
                if (/models\/(?:arabic|runtime)/.test(request.url())) models.push(request.url());
            });
            await page.goto(base + '#!/search');
            await page.locator('#arabic-search-assistant > summary').click();
            const box = page.locator('#assistant-request');
            const list = page.locator('#assistant-completions');
            const option = (label) => list.getByRole('option').filter({ has: page.locator('span', { hasText: new RegExp('^' + label + '$') }) });
            const check = page.locator('#assistant-check');
            const press = (locator) => (width < 800 ? locator.tap() : locator.click());

            // A plain word leads to a phrase, and a phrase to a Quran word.
            await box.click();
            assert.equal(await list.getByRole('option').count(), 8);
            await box.pressSequentially('بعد');
            await press(option('اجمع ٣ كلمات بعد «…»'));
            assert.equal(await box.inputValue(), 'اجمع ٣ كلمات بعد «»');
            assert.equal(await box.evaluate((element) => element === document.activeElement && element.selectionStart), 18);
            assert.equal(await check.getAttribute('data-state'), 'incomplete');
            await box.pressSequentially('ولك');
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.locator('.search-assistant').screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-' + width + '.png') });
            await press(option('ولكن'));
            assert.equal(await box.inputValue(), 'اجمع ٣ كلمات بعد «ولكن»');
            assert.equal(await check.getAttribute('data-state'), 'supported');
            await list.waitFor({ state: 'hidden' });
            await press(page.getByRole('button', { name: 'في بداية الآية فقط', exact: true }));
            await press(page.getByRole('button', { name: 'اقترح أجزاء البحث', exact: true }));
            await page.locator('.assistant-proposal').waitFor();
            assert.deepEqual(await page.locator('.assistant-proposal ol > li').allTextContents(), ['جمع 3 من الكلمات بعد «ولكن»']);
            assert.equal(await page.locator('.assistant-settings li').count(), 1);

            // Keyboard only, with the root index loaded on demand.
            await box.fill('');
            await box.pressSequentially('جذر صبر');
            await option('ابحث عن كلمات من جذر «صبر»').waitFor();
            await box.press('ArrowDown');
            await list.locator('li.is-active').waitFor();
            assert.equal(await box.getAttribute('aria-activedescendant'), 'assistant-completion-0');
            await box.press('Enter');
            assert.equal(await box.inputValue(), 'ابحث عن كلمات من جذر «صبر»');
            await box.press('Enter');
            await page.locator('.assistant-roots').waitFor();
            await page.getByRole('button', { name: 'استخدم هذه الأجزاء', exact: true }).click();
            await page.locator('quran-root-block').waitFor();

            // An ayah with several roots: two words of one root are refused, two roots become one search part.
            const ask = page.getByRole('button', { name: 'اقترح أجزاء البحث', exact: true });
            await box.fill('ابحث عن آية تجمع جذور «مغفرة» و«غفور»');
            await ask.click();
            await page.locator('.assistant-status', { hasText: 'من الجذر نفسه' }).waitFor();
            await box.fill('');
            await box.pressSequentially('آية تجمع جذور مغفرة ورحمة');
            await press(option('ابحث عن آية تجمع جذور «مغفرة» و«رحمة»'));
            await page.locator('#assistant-check[data-state=supported]').waitFor();
            await ask.click();
            await page.locator('.assistant-roots li').nth(1).waitFor();
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.locator('.search-assistant').screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-roots-' + width + '.png') });
            assert.equal(await page.locator('.assistant-root-toggle').count(), 0);
            await page.getByRole('button', { name: 'استخدم هذه الأجزاء', exact: true }).click();
            await page.locator('.all-roots .root-block-words').nth(1).waitFor();
            await page.locator('.primary-search').click();
            await page.locator('.results-summary').getByText('91 آية مطابقة').waitFor();
            assert.equal(await page.locator('.builder-error').count(), 0);

            // Escape closes; a space after a complete request offers longer ones.
            await box.fill('');
            await box.pressSequentially('ابحث عن «الله» ');
            await option('ابحث عن «الله» ثم «…» متجاورتين').waitFor();
            await box.press('Escape');
            await list.waitFor({ state: 'hidden' });
            await box.pressSequentially('ثم');
            await list.waitFor();
            await box.fill('ابحث عن «الله»');
            await list.waitFor({ state: 'hidden' });
            await page.getByRole('button', { name: 'اقترح أجزاء البحث', exact: true }).click();
            await page.locator('.assistant-proposal').waitFor();

            // Other wordings are not guessed.
            await box.fill('ما حكم الربا');
            assert.equal(await check.getAttribute('data-state'), 'unsupported');
            await box.press('Enter');
            await page.locator('.assistant-status', { hasText: 'لم أفهم هذه الصياغة' }).waitFor();
            assert.equal(await page.locator('.assistant-proposal').count(), 0);

            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'overflow at ' + width);
            assert.deepEqual(models, [], 'Nothing of the model is downloaded');
            assert.deepEqual(errors, []);
            await page.close();
            console.log('Assistant completions: ' + width + 'px passed');
        }
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
