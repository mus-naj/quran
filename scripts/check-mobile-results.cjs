// Usage: node scripts/check-mobile-results.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const openManualSearch = require('./open-manual-search.cjs');
const base = new URL(process.argv[2] || 'http://127.0.0.1:8780/');
base.hash = '!/search';

async function overflowing(page) {
    return page.evaluate(() =>
        [...document.querySelectorAll('body *')]
            .filter((element) => {
                const box = element.getBoundingClientRect();
                return box.width && box.height && (box.right > innerWidth + 1 || box.left < -1);
            })
            .map((element) => `${element.tagName}.${element.className}`),
    );
}

async function checkPhone(browser, width) {
    const context = await browser.newContext({
        viewport: { width, height: 800 }, isMobile: true, hasTouch: true,
    });
    const page = await context.newPage();
    await openManualSearch(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base.href);
    await page.locator('.block-text').first().waitFor();

    // The search button stays on screen while the long form is being filled.
    await page.locator('.block-text').first().scrollIntoViewIfNeeded();
    const button = await page.locator('.primary-search').boundingBox();
    assert.ok(button.y >= 0 && button.y + button.height <= 800, 'search button within reach');

    await page.locator('.block-text').first().fill('الله');
    await page.locator('.primary-search').tap();
    const first = page.locator('#data-list > li').first();
    await first.waitFor();
    const top = () => first.evaluate((element) => element.getBoundingClientRect().top);
    await page.waitForFunction(() => document.querySelector('#main-container').getBoundingClientRect().top < 5);
    assert.ok((await top()) < 480, `first verse on the first screen, at ${await top()}`);
    assert.deepEqual(await overflowing(page), []);

    const actions = first.locator('.context-actions button');
    assert.equal((await actions.nth(0).boundingBox()).y, (await actions.nth(1).boundingBox()).y);

    // Page links are few and big enough to tap, and open the page from its start.
    const links = page.locator('.pagination a:visible');
    assert.ok((await links.count()) <= 7);
    for (const box of await links.evaluateAll((all) =>
        all.map((link) => link.getBoundingClientRect()).map(({ width, height }) => ({ width, height })),
    )) assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
    const verse = await first.innerText();
    await page.getByRole('link', { name: 'التالي »', exact: true }).tap();
    await page.waitForFunction(
        (old) => document.querySelector('#data-list > li').innerText !== old, verse,
    );
    assert.ok(Math.abs(await top()) < 60, `new page starts at its first verse, at ${await top()}`);

    // Filters are collapsed, and a selection stays visible after collapsing them again.
    const toggle = page.locator('.results-filter-toggle');
    const filters = page.locator('#results-filters');
    assert.equal(await filters.isVisible(), false);
    await toggle.tap();
    await page.locator('.results-filter-toggle[aria-expanded=true]').waitFor();
    assert.deepEqual(await overflowing(page), []);
    await filters.locator('.filter').nth(1).getByRole('checkbox').first().check();
    await toggle.tap();
    await filters.waitFor({ state: 'hidden' });
    assert.match(await toggle.innerText(), /1 محدد/);
    assert.deepEqual(errors, []);
    await context.close();
}

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of [320, 360, 412]) await checkPhone(browser, width);

        // A desktop window keeps the sidebar open beside the verses, with no toggle.
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        await openManualSearch(page);
        await page.goto(base.href);
        await page.locator('.block-text').first().fill('الله');
        await page.locator('.primary-search').click();
        await page.locator('#data-list > li').first().waitFor();
        assert.equal(await page.locator('.results-filter-toggle').isVisible(), false);
        assert.equal(await page.locator('#results-filters').isVisible(), true);
        console.log('Mobile results checks passed.');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
