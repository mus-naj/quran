// Check the AI answers of the questions page with simulated Claude and OpenAI services. No real key is needed or used.
// Run against a local or published copy using Chrome/Chromium with Playwright installed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// With --semantic the ChatGPT answer also ranks with the in-browser meaning model.
const semantic = process.argv.includes('--semantic');
const base = process.argv[2] || 'http://127.0.0.1:8780/quran/';
const claudeKey = 'sk-ant-api03-' + 'simulated'.repeat(4) + 'AbCd';
const openaiKey = 'sk-proj-' + 'simulated'.repeat(4) + 'WxYz';
const question = 'ما فضل ليلة القدر؟';
const answer = 'ليلة القدر خير من ألف شهر. [[97:1-3]]\n\nنزل فيها القرآن. [[97:1, 44:3]]\n\nنقطة بمرجع لم يبحث عنه. [[2:255]]';
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'text/event-stream' };
const calls = [
    ['search_text', { text: 'ليلة القدر' }],
    ['search_root', { word: 'قدر', limit: 3 }],
    ['search_by_meaning', { query: 'نزول القرآن في ليلة مباركة' }],
    ['get_ayat', { surah: 97, from: 1, to: 5 }],
    ['get_ayat', { surah: 44, from: 1, to: 4 }],
];
const sse = (events) => events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');

function claudeReply(body) {
    const final = body.messages.length > 1;
    const blocks = final ? [{ type: 'text', text: answer }]
        : [{ type: 'text', text: 'سأبحث أولاً.' }, ...calls.map(([name, input], i) => ({ type: 'tool_use', id: 'toolu_' + i, name, input }))];
    return sse([
        { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } },
        ...blocks.flatMap((block, index) => [
            { type: 'content_block_start', index, content_block: block.type === 'text' ? { type: 'text', text: '' } : { ...block, input: {} } },
            { type: 'content_block_delta', index, delta: block.type === 'text' ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } },
            { type: 'content_block_stop', index },
        ]),
        { type: 'message_delta', delta: { stop_reason: final ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 9 } },
        { type: 'message_stop' },
    ]);
}

function openaiReply(body) {
    const final = body.input.length > 1;
    const output = final
        ? [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: answer, annotations: [] }] }]
        : [{ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' },
            ...calls.map(([name, input], i) => ({ type: 'function_call', id: 'fc_' + i, call_id: 'call_' + i, name, arguments: JSON.stringify(input), status: 'completed' }))];
    const response = { id: 'resp_1', object: 'response', created_at: 1, model: body.model, status: 'in_progress', output: [], tools: [], error: null, incomplete_details: null };
    let sequence_number = 0;
    return sse([
        { type: 'response.created', response },
        ...output.flatMap((item, output_index) => item.type !== 'message'
            ? [{ type: 'response.output_item.added', output_index, item }, { type: 'response.output_item.done', output_index, item }]
            : [
                { type: 'response.output_item.added', output_index, item: { ...item, content: [] } },
                { type: 'response.content_part.added', output_index, content_index: 0, item_id: item.id, part: { type: 'output_text', text: '', annotations: [] } },
                { type: 'response.output_text.delta', output_index, content_index: 0, item_id: item.id, delta: answer },
                { type: 'response.output_text.done', output_index, content_index: 0, item_id: item.id, text: answer },
                { type: 'response.output_item.done', output_index, item },
            ]),
        { type: 'response.completed', response: { ...response, status: 'completed', output } },
    ].map((event) => ({ ...event, sequence_number: sequence_number++ })));
}

(async function () {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const errors = [];
        const requests = [];
        const modelFiles = [];
        context.on('request', (request) => { if (/\/onnx\//.test(request.url())) modelFiles.push(request.url()); });
        let failWith = 0;
        let hideReplies = false;
        const open = async (hash) => {
            const page = await context.newPage();
            page.on('pageerror', (error) => errors.push(error.message));
            page.on('console', (message) => { if (/Content Security Policy|sk-/.test(message.text())) errors.push(message.text()); });
            await page.goto(base + hash);
            await page.locator('.questions-examples button').first().waitFor();
            return page;
        };
        await context.route(/^https:\/\/api\.(?:anthropic|openai)\.com\//, async (route) => {
            const request = route.request();
            if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
            const claude = request.url().startsWith('https://api.anthropic.com/');
            const all = await request.allHeaders();
            const body = request.method() === 'POST' ? request.postDataJSON() : null;
            requests.push({ claude, url: request.url(), key: all.authorization, body });
            if (hideReplies) return route.abort('failed');
            if (failWith) return route.fulfill({ status: failWith, headers: { ...headers, 'content-type': 'application/json', 'x-should-retry': 'false' }, body: JSON.stringify({ error: { type: 'x', message: 'bad key ' + claudeKey } }) });
            if (!body) return route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' }, body: '{"id":"model"}' });
            await route.fulfill({ status: 200, headers, body: claude ? claudeReply(body) : openaiReply(body) });
        });
        const connect = async (page, key, options = []) => {
            await page.getByRole('button', { name: 'أجب عن أسئلتي بـ Claude أو ChatGPT' }).click();
            await page.locator('#ai-key').fill(key);
            for (const text of options) await page.getByLabel(text).check();
            await page.getByRole('button', { name: 'استخدم هذا المفتاح' }).click();
        };
        const ask = async (page) => {
            await page.locator('#questions-input').fill(question);
            await page.getByRole('button', { name: 'ابحث عن إجابة', exact: true }).click();
        };
        const stored = (page) => page.evaluate(async () => {
            const databases = (await indexedDB.databases()).filter((item) => item.name === 'quran-ai-key');
            const records = databases.length ? await new Promise((resolve) => {
                const opening = indexedDB.open('quran-ai-key');
                opening.onsuccess = () => {
                    const request = opening.result.transaction('connection').objectStore('connection').getAll();
                    request.onsuccess = () => { opening.result.close(); resolve(request.result); };
                };
            }) : [];
            return {
                other: JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]), count: records.length,
                exportable: records.some((record) => record.secret.extractable),
                text: records.map((record) => new TextDecoder('latin1').decode(record.data)).join(''),
            };
        });

        // Without a key nothing changes and no service is contacted.
        let page = await open('#!/questions');
        await ask(page);
        await page.locator('.questions-response').waitFor();
        assert.equal(await page.locator('.ai-answer, .ai-start').count(), 0);
        assert.equal(requests.length, 0);

        // Text that is not a key never leaves the page.
        await connect(page, 'sk-ant-admin01-' + 'x'.repeat(40));
        await page.getByRole('alert').waitFor();
        assert.equal(requests.length, 0);
        await page.getByRole('button', { name: 'إلغاء', exact: true }).click();

        // A refused key is reported without repeating the service's message.
        failWith = 401;
        await connect(page, claudeKey);
        await page.getByText('رفضت الخدمة المفتاح').waitFor();
        assert.ok(!(await page.locator('body').innerText()).includes('simulated'));
        failWith = 0;
        await page.getByRole('button', { name: 'إلغاء', exact: true }).click();

        for (const [name, key, claude] of [['Claude', claudeKey, true], ['ChatGPT', openaiKey, false]]) {
            requests.length = 0;
            await connect(page, key, semantic && !claude ? ['نموذج البحث بالمعنى'] : []);
            await page.locator('.ai-connected').getByText(name).waitFor();
            await ask(page);
            await page.locator('.ai-answer').getByText('إجابة ' + name).waitFor();
            await page.locator('.ai-answer').getByText('وليس تفسيراً معتمداً').waitFor({ timeout: 110_000 });

            assert.ok(requests.every((request) => request.claude === claude && request.key === 'Bearer ' + key), name + ' key went to its own service');
            const bodies = requests.map((request) => request.body).filter(Boolean);
            assert.equal(bodies.length, 2);
            assert.ok(!JSON.stringify(bodies).includes(key));
            const results = claude ? bodies[1].messages.at(-1).content.map((block) => block.content) : bodies[1].input.filter((item) => item.type === 'function_call_output').map((item) => item.output);
            assert.equal(results.length, calls.length);
            assert.match(results[0], /\[97:1\]/);
            assert.match(results[2], /^Ayat ranked by relevance:/);
            assert.ok(results.every((text) => !/failed/.test(text)));
            if (!claude) {
                assert.equal(bodies[0].store, false);
                assert.ok(bodies[1].input.some((item) => item.type === 'reasoning' && item.encrypted_content));
            }

            assert.equal(await page.locator('.questions-abstention').count(), 0);
            if (semantic && !claude) assert.ok(modelFiles.some((url) => url.endsWith('model_quantized.onnx')));
            else assert.equal(modelFiles.length, 0);

            const panel = page.locator('.ai-answer');
            assert.equal(await panel.locator('.ai-steps li').count(), calls.length);
            assert.equal(await panel.locator('.questions-point').count(), 3);
            assert.deepEqual(await panel.locator('.questions-ayah a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
                ['1', '2', '3', '1'].map((n) => '#!/surah?id=97#ayah-' + n).concat('#!/surah?id=44#ayah-3'));
            assert.equal(await panel.locator('blockquote').count(), 4);
            assert.equal(await panel.getByText('لم نجده في نتائج البحث').count(), 1);
            assert.ok(!page.url().includes('sk-'));
            const saved = await stored(page);
            assert.equal(saved.count, 0);
            assert.ok(!saved.other.includes('simulated'));

            for (const [suffix, width] of [['', 1280], ['-phone', 390]]) {
                await page.setViewportSize({ width, height: 900 });
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, width + 'px overflow');
                if (process.env.AI_SCREENSHOT && claude) await page.screenshot({ path: process.env.AI_SCREENSHOT + suffix + '.png', fullPage: width > 500 });
            }
            await page.setViewportSize({ width: 1280, height: 900 });

            // A step opens the same search on the site.
            const [search] = await Promise.all([context.waitForEvent('page'), panel.locator('.ai-steps a').first().click()]);
            await search.locator('#search-results, .searched-for, .result').first().waitFor();
            await search.close();
            // OpenAI's refusals can arrive without the header that lets the page read them; the browser then reports a failed request.
            if (!claude) {
                hideReplies = true;
                await ask(page);
                await page.getByText('لم تصل إجابة من OpenAI').waitFor();
                hideReplies = false;
            }
            await page.getByRole('button', { name: 'احذف المفتاح' }).click();
        }

        // Prepared topics, opened links and verse numbers do not spend money by themselves.
        requests.length = 0;
        await connect(page, claudeKey, ['احفظ المفتاح']);
        await page.getByText('المفتاح محفوظ مشفّراً').waitFor();
        await page.locator('.questions-examples button').first().click();
        await page.locator('.ai-start').waitFor();
        const saved = await stored(page);
        assert.equal(saved.count, 1);
        assert.equal(saved.exportable, false);
        assert.ok(!(saved.text + saved.other).includes('simulated'));
        const link = page.url();
        await page.close();
        page = await open(link.slice(base.length));
        await page.getByText('المفتاح محفوظ مشفّراً').waitFor();
        await page.locator('.ai-start').waitFor();
        await page.locator('#questions-input').fill('2:255');
        await page.getByRole('button', { name: 'ابحث عن إجابة', exact: true }).click();
        await page.locator('.ai-start').waitFor();
        assert.equal(requests.filter((request) => request.body).length, 0);

        // The remembered key works after a reload, and deleting it removes the record.
        await page.locator('.ai-start').click();
        await page.locator('.ai-answer').getByText('وليس تفسيراً معتمداً').waitFor();
        assert.equal(requests.at(-1).key, 'Bearer ' + claudeKey);
        await page.getByRole('button', { name: 'احذف المفتاح' }).click();
        await page.waitForTimeout(200);
        assert.equal((await stored(page)).count, 0);

        // Script on the page cannot send the key anywhere else.
        const blocked = await page.evaluate(() => fetch('https://example.com/').then(() => false, () => true));
        assert.ok(blocked);
        assert.ok(errors.length && errors.every((message) => /example\.com/.test(message)), errors.join('\n'));
        console.log('AI answers: passed');
    } finally {
        await browser.close();
    }
})().catch(function (error) {
    console.error(error);
    process.exitCode = 1;
});
