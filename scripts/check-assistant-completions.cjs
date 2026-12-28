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
            page.setDefaultTimeout(10000);
            const errors = [];
            const models = [];
            page.on('pageerror', (error) => errors.push(error.message));
            page.on('request', (request) => {
                if (/models\/(?:arabic|runtime)/.test(request.url())) models.push(request.url());
            });
            await page.goto(base + '#!/search');
            await page.locator('#assistant-request').waitFor();
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-start-' + width + '.png') });
            const search = page.locator('.assistant-search');
            const summary = page.locator('.results-summary');
            // Only the search box is shown; the parts are one click away.
            assert.equal(await page.locator('.query-builder').isVisible(), false);
            const box = page.locator('#assistant-request');
            const list = page.locator('#assistant-completions');
            const option = (label) => list.getByRole('option').filter({ has: page.locator('span', { hasText: new RegExp('^' + label + '$') }) });
            const press = (locator) => (width < 800 ? locator.tap() : locator.click());

            // A plain word leads to a phrase, and a phrase to a Quran word.
            await box.click();
            // Every phrase can be found by scrolling.
            assert.ok(await list.getByRole('option').count() > 80);
            await box.pressSequentially('بعد');
            await press(option('اجمع ٣ كلمات بعد «…»'));
            assert.equal(await box.inputValue(), 'اجمع ٣ كلمات بعد «»');
            assert.equal(await box.evaluate((element) => element === document.activeElement && element.selectionStart), 18);
            await page.locator('#assistant-check[data-state=incomplete]').waitFor();
            await box.pressSequentially('ولك');
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.locator('.search-assistant').screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-' + width + '.png') });
            await press(option('ولكن'));
            assert.equal(await box.inputValue(), 'اجمع ٣ كلمات بعد «ولكن»');
            await page.locator('#assistant-check[data-state=supported]').waitFor();
            // A complete request goes on with a next part or a condition.
            await list.locator('li:first-child', { hasText: 'تتبعها' }).waitFor();
            await press(option('في بداية الآية فقط'));
            assert.equal(await box.inputValue(), 'اجمع ٣ كلمات بعد «ولكن»، في بداية الآية فقط');
            await press(search);
            await page.locator('.searched-for', { hasText: 'جمع 3 من الكلمات بعد «ولكن»' }).waitFor();
            assert.equal(await page.locator('#search-from-beginning').isChecked(), true);
            assert.equal(await page.locator('.query-builder').isVisible(), false);

            // One click searches for a plain word. The link keeps the request.
            await box.fill('رحمة');
            await press(search);
            await page.locator('.searched-for', { hasText: '«رحمة»' }).waitFor();
            await page.locator('#data-list > li').first().waitFor();
            await page.waitForFunction(() => Math.abs(document.getElementById('main-container').getBoundingClientRect().top) < 2);
            assert.equal(await page.locator('.share-search button').isEnabled(), true);
            await page.reload();
            await page.locator('#data-list > li').first().waitFor();
            assert.equal(await box.inputValue(), 'رحمة');
            assert.equal(await page.locator('.query-builder').isVisible(), false);

            // «تتبعها» adds the next part, as often as needed.
            await box.fill('');
            await box.pressSequentially('الله');
            await option('تتبعها').waitFor();
            // It is in sight without scrolling, and so is the start of the list that follows.
            await list.evaluate((element) => { element.scrollTop = 0; });
            const inSight = (label) => option(label).evaluate((item) =>
                item.getBoundingClientRect().bottom <= item.parentElement.getBoundingClientRect().bottom);
            assert.ok(await inSight('تتبعها'));
            await list.evaluate((element) => { element.scrollTop = 60; });
            await press(option('تتبعها'));
            await option('تتبعها كلمة «…»').waitFor();
            assert.equal(await list.evaluate((element) => element.scrollTop), 0);
            assert.equal(await box.inputValue(), 'ابحث عن كلمة «الله» كاملة تتبعها ');
            await page.locator('#assistant-check[data-state=incomplete]').waitFor();
            await press(option('تتبعها كلمة من جذر «…»'));
            await box.pressSequentially('غفر');
            await press(option('غفر'));
            await press(option('تتبعها'));
            await press(option('تتبعها كلمة «…»'));
            await box.pressSequentially('رحيم');
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-next-' + width + '.png') });
            await press(option('رحيم'));
            assert.equal(await box.inputValue(), 'ابحث عن كلمة «الله» كاملة تتبعها كلمة من جذر «غفر» تتبعها كلمة «رحيم»');
            await press(search);
            await page.locator('.searched-for', { hasText: 'غ ف ر' }).waitFor();
            await page.locator('#data-list > li').first().waitFor();
            assert.match((await page.locator('#data-list > li').first().innerText()).replace(/[\u064B-\u0652\u0670]/g, ''), /الله غفور رحيم/);
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-results-' + width + '.png') });

            // «كلمة» without a text is any word next to another part.
            await box.fill('كلمة تتبعها كلمة من جذر «أله»');
            await page.locator('#assistant-check[data-state=supported]').waitFor();
            await press(search);
            await page.locator('.searched-for', { hasText: 'كلمة غير محددة، ثم ' }).waitFor();
            await page.locator('#data-list > li').first().waitFor();
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-any-word-' + width + '.png') });

            // Conditions are chosen one after the other: words to exclude, a surah, and whole words.
            await box.fill('');
            await box.pressSequentially('ابحث عن نص «رحم»');
            await press(option('واستبعد الآيات التي تحتوي جذر «…»'));
            await box.pressSequentially('عذب');
            await press(option('عذب'));
            await press(option('في سورة …'));
            await box.pressSequentially('الب');
            await press(option('البقرة'));
            assert.equal(await box.inputValue(), 'ابحث عن نص «رحم» واستبعد الآيات التي تحتوي جذر «عذب»، في سورة البقرة');
            await press(option('مطابقة البحث كله من بداية كلمة'));
            await page.locator('#assistant-check[data-state=supported]').waitFor();
            await press(search);
            await page.locator('.searched-for', { hasText: 'البقرة' }).waitFor();
            await page.locator('#data-list > li').first().waitFor();
            assert.equal(await page.locator('.query-builder').isVisible(), false);
            // The link gives the same search again.
            const found = await summary.innerText();
            await page.reload();
            await page.locator('#data-list > li').first().waitFor();
            assert.equal(await summary.innerText(), found);

            // Two successive ayat, with a separator between them in every result.
            await box.fill('');
            await box.pressSequentially('آية تشتمل');
            await press(option('آية تشتمل على «…» تليها آية تشتمل على «…»'));
            await box.pressSequentially('رحمة');
            await press(option('رحمة'));
            await box.pressSequentially('عذاب');
            await press(option('عذاب'));
            assert.equal(await box.inputValue(), 'آية تشتمل على «رحمة» تليها آية تشتمل على «عذاب»');
            await press(search);
            await page.locator('.searched-for', { hasText: 'تليها آية تشتمل على' }).waitFor();
            const pair = page.locator('#data-list > li').first();
            await pair.locator('.ayah-separator', { hasText: 'الآية التالية' }).waitFor();
            assert.equal(await pair.locator('.ayah-separator').count(), 1);
            assert.equal(await pair.locator(':scope > p').count(), 2);
            if (process.env.ASSISTANT_SCREENSHOT) {
                await page.waitForTimeout(500);
                await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-pair-' + width + '.png') });
            }
            await page.locator('.manual-search > summary').click();
            assert.equal(await page.locator('.query-block select').evaluateAll((all) => all.filter((element) => element.value === 'anywhere').length), 1);
            await page.locator('.manual-search > summary').click();

            // Several parts of one ayah, with one more added after the first two.
            await box.fill('');
            await box.pressSequentially('الآية تحتوي');
            await press(option('الآية تحتوي على «…» و«…»'));
            await box.pressSequentially('رحمة');
            await press(option('رحمة'));
            await box.pressSequentially('عذاب');
            await press(option('عذاب'));
            await press(option('و …'));
            await press(option('و«…»'));
            await box.pressSequentially('الله');
            await press(option('الله'));
            assert.equal(await box.inputValue(), 'الآية تحتوي على «رحمة» و«عذاب» و«الله»');
            await press(search);
            await page.locator('.searched-for', { hasText: 'آية تشتمل على جزء من كلمة «رحمة»، وجزء من كلمة «عذاب»، وجزء من كلمة «الله»' }).waitFor();
            await page.locator('#data-list > li').first().waitFor();
            assert.equal(await page.locator('.ayah-separator').count(), 0);
            assert.ok(await page.locator('#data-list > li').first().locator('.highlightedText').count() >= 3);
            if (process.env.ASSISTANT_SCREENSHOT) {
                await page.waitForTimeout(500);
                await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-several-' + width + '.png') });
            }
            await page.locator('.manual-search > summary').click();
            assert.equal(await page.locator('.query-block').count(), 5);
            assert.equal(await page.locator('#new-block-type option[value=sameAyah]').count(), 1);
            await page.locator('.manual-search > summary').click();

            // «تتصل بها» goes on inside the word.
            await box.fill('');
            await box.pressSequentially('ابحث عن نص «عل»');
            await press(option('تتصل بها'));
            await press(option('تتصل بها الحرف «…» مع كسرة'));
            await box.pressSequentially('م');
            await page.locator('#assistant-check[data-state=supported]').waitFor();
            await press(search);
            await page.locator('.searched-for', { hasText: '«عل»' }).waitFor();
            await page.locator('#data-list > li').first().waitFor();
            await box.fill('');
            await box.pressSequentially('الله');
            await press(search);
            await page.locator('.searched-for', { hasText: '«الله»' }).waitFor();
            await box.fill('ابحث عن كلمة «الله» كاملة تتبعها كلمة من جذر «غفر» تتبعها كلمة «رحيم»');
            await press(search);
            await page.locator('.searched-for', { hasText: 'غ ف ر' }).waitFor();

            // The parts are there to edit, and a manual search empties the box.
            await page.locator('.manual-search > summary').click();
            assert.equal(await page.locator('.query-block').count(), 3);
            await page.locator('.primary-search').click();
            await page.waitForFunction(() => document.querySelector('#assistant-request').value === '');
            await page.locator('.manual-search > summary').click();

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
            await page.locator('.searched-for', { hasText: 'ص ب ر' }).waitFor();

            // An ayah with several roots: two words of one root are refused, two roots become one search part.
            await box.fill('ابحث عن آية تجمع جذور «مغفرة» و«غفور»');
            await search.click();
            await page.locator('.assistant-status', { hasText: 'من الجذر نفسه' }).waitFor();
            await box.fill('');
            await box.pressSequentially('آية تجمع جذور مغفرة ورحمة');
            await press(option('ابحث عن آية تجمع جذور «مغفرة» و«رحمة»'));
            await page.locator('#assistant-check[data-state=supported]').waitFor();
            await search.click();
            await page.locator('.assistant-roots li').nth(1).waitFor();
            if (process.env.ASSISTANT_SCREENSHOT)
                await page.locator('.search-assistant').screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace('.png', '-roots-' + width + '.png') });
            assert.equal(await page.locator('.assistant-root-toggle').count(), 0);
            await summary.getByText('91 آية مطابقة').waitFor();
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
            await box.press('Enter');
            await list.waitFor({ state: 'hidden' });
            await page.locator('.searched-for', { hasText: '«الله»' }).waitFor();

            // Other wordings are not guessed.
            await box.fill('ما حكم الربا');
            await page.locator('#assistant-check[data-state=unsupported]').waitFor();
            await box.press('Enter');
            await page.locator('.assistant-status', { hasText: 'لم أفهم هذه الصياغة' }).waitFor();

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
