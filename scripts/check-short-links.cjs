// Links are short, and the longer links that were shared before still open.
// Usage: node scripts/check-short-links.cjs http://127.0.0.1:8780/quran/
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const token = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    // Each address opens in a new page, as it does for someone who receives it.
    const open = async (route, ready) => {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(base + route);
        await page.locator(ready).first().waitFor();
        const text = await page.locator(ready).allInnerTexts();
        return { page, text, errors };
    };
    try {
        const search = { s: 'العالمين\uE004الرحمن', qb: JSON.stringify([{ type: 'text', value: 'العالمين' }, { type: 'ayahBreak' }, { type: 'text', value: 'الرحمن' }]) };
        const oldRoutes = {
            'first form': '#!/search?s=' + encodeURIComponent(search.s) + '&qb=' + encodeURIComponent(search.qb),
            'long form': '#!/search?q=v1.' + token(search),
        };
        for (const [name, route] of Object.entries(oldRoutes)) {
            const old = await open(route, '#data-list > li');
            await old.page.waitForURL(/#!\/search\?q=v2\.[\w-]+$/);
            const short = old.page.url().slice(base.length);
            assert.ok(short.length < route.length / 3, short);
            const again = await open(short, '#data-list > li');
            assert.deepEqual(again.text, old.text);
            assert.equal(again.page.url(), base + short);
            assert.deepEqual([...old.errors, ...again.errors], []);
            console.log('ok', name, route.length, '->', short.length);
        }

        const roots = await open('#!/roots?w=' + encodeURIComponent('علم'), '.roots-search-link');
        const href = await roots.page.locator('.roots-search-link').getAttribute('href');
        assert.match(href, /^#!\/search\?q=v2\.[\w-]+$/);
        await roots.page.locator('.roots-search-link').click();
        await roots.page.locator('#data-list > li').first().waitFor();
        assert.deepEqual(roots.errors, []);
        console.log('ok search from the roots page', href.length);

        const pressed = '.stats-tabs [aria-pressed=true]';
        const statistics = await open('#!/statistics?state=v1.' + token({ id: 2, tab: 'letters' }), pressed);
        assert.deepEqual(statistics.text, ['الحروف']);
        await statistics.page.getByRole('button', { name: 'أطوال الآيات', exact: true }).click();
        await statistics.page.waitForURL(/state=v2\.[\w-]+/);
        const again = await open(statistics.page.url().slice(base.length), pressed);
        assert.deepEqual(again.text, ['أطوال الآيات']);
        assert.deepEqual(statistics.errors, []);
        console.log('ok statistics');
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
