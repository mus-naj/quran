// Usage: node scripts/check-angular-search.cjs http://127.0.0.1:8780/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const openManualSearch = require('./open-manual-search.cjs');
const base = new URL(process.argv[2] || 'http://127.0.0.1:8780/');
const deployedSearch = new URL(base.href);
deployedSearch.hash = '!/search';
(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await openManualSearch(page);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(deployedSearch.href);
        const query = page.locator('.block-text').first();
        const firstAyah = page.locator('#data-list > li').first().locator('.ayah-source a').first();
        await query.fill('الله');
        await page.locator('.primary-search').click();
        await page.waitForURL(/#!\/search\?q=v2\.[\w-]+#main-container$/);
        await firstAyah.waitFor();
        assert.equal(await page.locator('#data-list > li').count(), 20);
        const href = await firstAyah.getAttribute('href');
        const q = page.url();
        const pageStatus = page.locator('.pagination-status');
        assert.match(await pageStatus.innerText(), /^الصفحة 1 من \d+$/);
        await page.getByRole('link', { name: 'التالي »', exact: true }).click();
        await page.waitForFunction(
            () =>
                document.querySelector('.pagination [aria-current=page]')?.textContent.trim() ===
                '2',
        );
        assert.notEqual(await firstAyah.getAttribute('href'), href);
        await page.locator('.pagination').getByRole('link', { name: 'الصفحة 3', exact: true }).click();
        await page.waitForFunction(
            () =>
                document.querySelector('.pagination [aria-current=page]')?.textContent.trim() ===
                '3',
        );
        assert.equal(page.url(), q, 'numeric pagination should never reload or navigate');
        await page.getByRole('link', { name: '« السابق', exact: true }).click();
        await page.waitForFunction(
            () =>
                document.querySelector('.pagination [aria-current=page]')?.textContent.trim() ===
                '2',
        );
        assert.match(await pageStatus.innerText(), /^الصفحة 2 من \d+$/);

        const sidebar = page.locator('#main-container section.left');
        const suwar = sidebar.locator('.filter').nth(1);
        await page.locator('.results-filter-toggle').click();
        await suwar.getByRole('checkbox').first().check();
        await page.waitForFunction(
            () =>
                new Set(
                    Array.from(
                        document.querySelectorAll('#data-list .ayah-source a[href*="id="]'),
                        (a) => a.getAttribute('href').match(/id=(\d+)/)[1],
                    ),
                ).size === 1,
        );
        const sources = await page
            .locator('#data-list .ayah-source a[href*="id="]')
            .evaluateAll((as) => as.map((a) => a.getAttribute('href')));
        assert.equal(new Set(sources.map((s) => s.match(/id=(\d+)/)[1])).size, 1);
        await suwar.getByRole('button', { name: 'إزالة التحديد' }).click();
        await page.waitForFunction(
            (unfilteredHref) =>
                document.querySelector('#data-list > li .ayah-source a')?.getAttribute('href') ===
                unfilteredHref,
            href,
        );
        assert.doesNotMatch(await sidebar.innerText(), /NaN/);

        await page
            .getByRole('button', { name: 'عبر آيتين: العالمين ← الرحمن', exact: true })
            .click();
        await page.waitForFunction(() =>
            Array.from(
                document.querySelectorAll('#data-list > li:first-child .ayah-source a'),
            ).some((a) => a.getAttribute('href').endsWith('#ayah-3')),
        );
        assert.ok(
            await page
                .locator('#data-list > li')
                .first()
                .locator('.ayah-source a[href^="#!/surah?id=1&ayat="][href$="#ayah-2"]')
                .count(),
        );
        await page
            .locator('#data-list > li')
            .first()
            .getByRole('button', { name: 'إظهار الآية السابقة' })
            .click();
        await page
            .locator('#data-list > li')
            .first()
            .locator('.ayah-context a[href="#!/surah?id=1#ayah-1"]')
            .waitFor();
        await page.getByRole('button', { name: 'نسخ رابط البحث' }).click();
        const share = await page.locator('#saved-search-link').inputValue();
        assert.match(share, /#!\/search\?q=v2\./);

        await page.locator('.search-library summary').click();
        await page.locator('.library-save').getByLabel('اسم البحث').fill('تجربة الحفظ');
        await page.locator('.library-save').getByLabel('المجموعة').fill('اختبار');
        await page.getByRole('button', { name: 'حفظ البحث الحالي' }).click();
        await page.locator('.library-entry strong').getByText('تجربة الحفظ').waitFor();
        await query.fill('كلمة معدلة');
        await page.getByRole('button', { name: 'فتح البحث تجربة الحفظ' }).click();
        await page.waitForFunction(() => document.querySelector('.block-text')?.value === 'العالمين');
        await page.getByRole('button', { name: 'تعديل البحث تجربة الحفظ' }).click();
        await page.locator('.library-edit').getByLabel('اسم البحث').fill('اسم جديد');
        await page.getByRole('button', { name: 'حفظ التعديل' }).click();
        await page.locator('.library-entry strong').getByText('اسم جديد').waitFor();
        await page.getByRole('button', { name: 'حذف البحث اسم جديد' }).click();
        await page.getByRole('button', { name: 'التراجع عن حذف البحث' }).click();
        await page.locator('.library-entry strong').getByText('اسم جديد').waitFor();
        const [file] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'تصدير المكتبة JSON' }).click(),
        ]);
        assert.equal(file.suggestedFilename(), 'quran-search-library.json');
        await page.locator('.library-import-label input').setInputFiles(await file.path());
        await page.getByText(/تم استيراد 0 من الأبحاث الجديدة/).waitFor();

        await page.goto(share);
        await firstAyah.waitFor();
        assert.equal(await query.inputValue(), 'العالمين');
        for (const width of [320, 390, 1280]) {
            await page.setViewportSize({ width, height: 844 });
            assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
                false,
                width + 'px overflow',
            );
        }

        await page.getByRole('button', { name: 'الكلمة التالية للفظ الله' }).click();
        const frequency = page.locator('.left .filter').first().locator('.scroll-container');
        await frequency.locator('input[type=checkbox]').first().waitFor();
        const count = await frequency.locator('input[type=checkbox]').count();
        assert.equal(count, 200, 'Show the first 200 frequencies before scrolling');
        await frequency.evaluate((node) => {
            node.scrollTop = node.scrollHeight;
        });
        await frequency.locator('input[type=checkbox]').nth(count).waitFor();

        const legacySearch = new URL(base.href);
        legacySearch.hash = '!/search?s=' + encodeURIComponent('رحمة') + '&filter_suwar=2';
        await page.goto(legacySearch.href);
        await page.waitForURL(/#!\/search\?q=v2\./);
        await page.waitForFunction(() => document.querySelector('.block-text')?.value === 'رحمة');
        await firstAyah.waitFor();
        assert.match(await firstAyah.getAttribute('href'), /id=2&ayat=[\d,-]+&match=[\w.-]+#ayah-/);

        await query.fill('زنجبيلا');
        await page.locator('.primary-search').click();
        await page.waitForFunction(
            () => document.querySelectorAll('#data-list > li').length === 1,
        );
        assert.equal(await page.locator('.pagination').count(), 0, 'One page needs no paging');
        assert.deepEqual(errors, []);
        console.log(
            'Search UI passed paging, filters, context, cross-ayah, current and legacy links, library, mobile layout, and scrolling.',
        );
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
