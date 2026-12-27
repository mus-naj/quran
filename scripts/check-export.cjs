// The ayat of a search exported to Excel and Word, and the links in them.
// Usage: node scripts/check-export.cjs http://127.0.0.1:8780/quran/ [folder that keeps the files]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const folder = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), 'quran-export-'));

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of [1280, 390, 320]) {
            const page = await browser.newPage({ viewport: { width, height: 900 } });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.goto(base + '#!/search?s=' + encodeURIComponent('الرحمن'));
            const buttons = page.locator('.export-results button');
            await buttons.first().waitFor();
            assert.equal(await buttons.count(), 3);
            for (const box of await buttons.evaluateAll((all) => all.map((item) => [item.scrollWidth, item.clientWidth])))
                assert.ok(box[0] <= box[1], 'the label fits its button');
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
            await page.locator('.export-results').screenshot({ path: path.join(folder, `buttons-${width}.png`) });

            for (const [name, extension] of [['Excel', 'xlsx'], ['Word', 'docx']]) {
                const [download] = await Promise.all([
                    page.waitForEvent('download'),
                    page.getByRole('button', { name: 'تصدير الآيات ' + name, exact: true }).click(),
                ]);
                assert.equal(download.suggestedFilename(), 'quran-ayat.' + extension);
                const file = path.join(folder, download.suggestedFilename());
                await download.saveAs(file);
                const text = fs.readFileSync(file, 'utf8');
                assert.ok(text.startsWith('PK'));
                const links = [...text.matchAll(/Target="([^"]*#!\/surah[^"]*)"/g)].map((match) => match[1].replace(/&amp;/g, '&'));
                assert.ok(links.length > 20, 'every page of results is exported');
                assert.equal(new Set(links).size, links.length, 'each ayah once');
                assert.ok(links.every((link) => link.split('#').length === 2), 'one # in each link');
                if (width === 1280) {
                    const reader = await browser.newPage();
                    await reader.goto(base + links[0].slice(links[0].indexOf('#')));
                    await reader.locator('.ayah.selected').first().waitFor();
                    assert.equal(await reader.locator('.ayah.selected').count(), 1);
                    await reader.close();
                }
            }
            assert.deepEqual(errors, []);
            await page.close();
        }
        console.log('Export checks passed; files in ' + folder);
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
