// The recitation in the reader, with a short tone in place of every audio file, so it needs no outside host.
// Usage: node scripts/check-recitation.cjs http://127.0.0.1:8780/quran/ [width]
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const widths = process.argv[3] ? [Number(process.argv[3])] : [1280, 390, 320];
const shots = process.env.RECITATION_SCREENSHOTS;

function tone(seconds) {
    const rate = 8000;
    const samples = Math.round(rate * seconds);
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
    for (let at = 0; at < samples; at++) wav.writeInt16LE(Math.sin(at / 4) * 3000, 44 + at * 2);
    return wav;
}

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        for (const width of widths) {
            const page = await browser.newPage({ viewport: { width, height: 800 } });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            page.on('console', (message) => /Content.Security/i.test(message.text()) && errors.push(message.text()));
            let asked = [];
            let broken = false;
            let length = 0.5;
            await page.route('https://cdn.islamic.network/**', (route) => {
                asked.push(new URL(route.request().url()).pathname.replace('/quran/audio/', ''));
                return broken ? route.abort() : route.fulfill({ contentType: 'audio/wav', body: tone(length) });
            });
            const button = (name) => page.getByRole('button', { name, exact: true });
            // Some names of surahs are written with their marks.
            const title = () => page.locator('.now').innerText().then((text) => text.replace(/[\u064b-\u0652]/g, ''));
            const reach = (text) => page.waitForFunction((wanted) => document.querySelector('.now')?.textContent.replace(/[\u064b-\u0652]/g, '') === wanted, text);
            const recited = () => page.locator('.ayah.recited').evaluateAll((all) => all.map((item) => item.id));
            const fits = async () =>
                assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at ' + width);
            const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}-${width}.png` });

            // A short surah: nothing is fetched before the press, then the basmala, the ayat in order, and the end.
            await page.goto(base + '#!/surah?id=112');
            await page.locator('.ayah').first().waitFor();
            assert.deepEqual(asked, []);
            await button('استمع').click();
            await reach('الإخلاص، البسملة');
            assert.equal(await page.locator('.basmala.recited').count(), 1);
            await reach('الإخلاص 1');
            assert.deepEqual(await recited(), ['ayah-1']);
            await reach('الإخلاص 4');
            await page.locator('recitation-bar').waitFor({ state: 'detached' });
            assert.deepEqual([...new Set(asked)], [1, 6222, 6223, 6224, 6225].map((id) => '128/ar.alafasy/' + id + '.mp3'));

            // Pause, go on, the next and previous ayah, another reciter, and the choices kept after a reload.
            length = 30;
            await page.goto(base + '#!/surah?id=2#ayah-255');
            await button('استمع من هنا').click();
            await reach('البقرة 255');
            await button('إيقاف مؤقت').click();
            await button('تشغيل').waitFor();
            await button('الآية التالية').click();
            await reach('البقرة 256');
            await button('إيقاف مؤقت').waitFor();
            await button('الآية السابقة').click();
            await reach('البقرة 255');
            await page.getByLabel('القارئ').selectOption('ar.husary');
            await page.waitForTimeout(200);
            assert.ok(asked.includes('128/ar.husary/262.mp3'));
            await button('إيقاف مؤقت').waitFor();
            await fits();
            await page.waitForTimeout(500);
            await shot('chosen');

            // Moving away keeps the recitation; its name brings the ayah back.
            await page.evaluate(() => scrollTo(0, 0));
            await button('الآية التالية').click();
            await reach('البقرة 256');
            await page.waitForTimeout(700);
            assert.equal(await page.evaluate(() => scrollY), 0, 'the text stays where the visitor moved it');
            await page.evaluate(() => (location.hash = '#!/surah?id=3'));
            await page.locator('#ayah-200').waitFor();
            assert.equal(await page.locator('.ayah').count(), 200);
            assert.equal(await title(), 'البقرة 256');
            await page.locator('.now').click();
            await page.locator('#ayah-256.recited').waitFor();
            await page.waitForFunction(() => {
                const box = document.getElementById('ayah-256').getBoundingClientRect();
                return box.top > 0 && box.top < innerHeight;
            });
            await page.reload();
            await page.locator('.ayah').first().waitFor();
            length = 0.5;
            asked = [];

            // Only the chosen ayat, each twice.
            await page.goto(base + '#!/surah?id=18&mark=1,10');
            await button('استمع إليها').click();
            await page.getByLabel('التكرار').selectOption('2');
            assert.equal(await page.getByLabel('القارئ').inputValue(), 'ar.husary');
            const started = Date.now();
            await page.locator('recitation-bar').waitFor({ state: 'detached' });
            assert.ok(Date.now() - started > 2000, 'every ayah is heard twice');
            assert.deepEqual([...new Set(asked)], [1, 2141, 2150].map((id) => '128/ar.husary/' + id + '.mp3'));

            // The page turns by itself, and a repeated page does not.
            await page.goto(base + '#!/surah?page=603');
            await page.locator('#ayah-111-5').waitFor();
            await page.locator('#ayah-111-5 .link').click();
            await button('استمع من هنا').click();
            await page.getByLabel('التكرار').selectOption('1');
            await reach('الإخلاص 1');
            await page.locator('#ayah-112-1.recited').waitFor();
            assert.match(page.url(), /page=604/);
            await page.getByLabel('التكرار').selectOption('all');
            await reach('الناس 6');
            await reach('الإخلاص، البسملة');
            await shot('page');
            await button('إنهاء التلاوة').click();
            await page.locator('recitation-bar').waitFor({ state: 'detached' });
            assert.equal(await page.locator('.recited').count(), 0);

            // No connection: a message, and another try.
            broken = true;
            await page.goto(base + '#!/surah?id=36');
            await page.locator('.ayah').first().waitFor();
            await button('استمع').click();
            await page.getByText('تعذّر تشغيل التلاوة').waitFor();
            await fits();
            broken = false;
            await button('تشغيل').click();
            await reach('يس 1');
            await page.locator('.night-button').evaluate((item) => item.click());
            await reach('يس 2');
            await shot('night');

            // Leaving the reader ends the recitation.
            await page.evaluate(() => (location.hash = '#!/help'));
            await page.locator('quran-reader').waitFor({ state: 'detached' });
            const before = asked.length;
            await page.waitForTimeout(1200);
            assert.equal(asked.length, before);
            assert.deepEqual(errors, []);
            await page.close();
            console.log('recitation ok at ' + width);
        }
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
