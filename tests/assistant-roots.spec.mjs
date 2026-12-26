import { readFileSync } from 'node:fs';
import {
    askForRoots, canChooseRoots, chooseRoots, readRequest, simpleProposal,
} from '../src/app/assistant/assistant-roots.mjs';
import { QuranSearchBlocks } from '../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';

const read = (name) => new URL('../' + name, import.meta.url);
const index = new QuranRoots.RootIndex(JSON.parse(readFileSync(read('data/quran-roots.json'), 'utf8')));
const weights = readFileSync(read('models/quran-roots-v1/weights.bin'));
const model = new QuranRoots.RootModel(
    JSON.parse(readFileSync(read('models/quran-roots-v1/model.json'), 'utf8')),
    weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.length),
);
const tools = { index, model: async () => model };
const make = (...blocks) => ({
    status: 'suggestion',
    blocks: blocks.map((block) => Object.assign(QuranSearchBlocks.create(block.type), block)),
});
const roots = (result) => result && result.chosen.map((choice) => [choice.text, choice.root, choice.reason]);

describe('Assistant root choice', () => {
    it('takes root wording out of the request and remembers its word', () => {
        const cases = [
            ['ابحث عن كلمات من جذر «رحم»', 'ابحث عن «رحم»', [true]],
            ['ابحث عن جذر ر ح م', 'ابحث عن «رحم»', [true]],
            ['ابحث عن الصبر ومشتقاته', 'ابحث عن «الصبر»', [true]],
            ['ابحث عن «رحمة» بكل صيغها', 'ابحث عن «رحمة»', [true]],
            ['ابحث عن «رحمة» وكل ما اشتق منها', 'ابحث عن «رحمة»', [true]],
            ['اجمع 3 كلمات بعد جذر «رحم»', 'اجمع 3 كلمات بعد «رحم»', [true]],
            ['أريد كلمات من جذر «رحم»، في بداية الآية فقط', 'ابحث عن نص «رحم» ، في بدايه الايه فقط', [true]],
            ['ابحث عن «الله» ثم «غفور» ومشتقاتها بينهما 2 كلمات', 'ابحث عن «الله» ثم «غفور» بينهما 2 كلمات', [false, true]],
            ['ابحث عن «رحمة» و«نور» ومشتقاتهما', 'ابحث عن «رحمة» و «نور»', [true, true]],
            ['أريد أحد الجذرين «علم» أو «عمل»', 'اريد احد الخيارين «علم» او «عمل»', [true, true]],
        ];
        for (const [request, text, asked] of cases) {
            const reading = readRequest(request);
            expect([reading.text, reading.roots]).withContext(request).toEqual([text, asked]);
        }
    });

    it('leaves other requests untouched, also when a quoted word is «جذر»', () => {
        for (const request of ['ابحث عن نص «الحمد»، في بداية الآية فقط', 'ابحث عن كلمة «جذر» كاملة']) {
            const reading = readRequest(request);
            expect(reading.text).toBe(request);
            expect(reading.roots).toEqual([false]);
            expect(reading.unclear).toBe(false);
        }
        expect(readRequest('ما جذر هذه الكلمة').unclear).toBe(true);
    });

    it('answers a plain root request with a root part', async () => {
        const reading = readRequest('ابحث عن كلمات من جذر «رحم»');
        expect(reading.simple).toBe(true);
        const result = await chooseRoots(simpleProposal(reading), reading, tools);
        expect(result.proposal.blocks[0].type).toBe('root');
        expect(result.proposal.blocks[0].root).toBe('رحم');
        expect(QuranSearchBlocks.compile(result.proposal.blocks).error).toBeFalsy();
    });

    it('widens only the words asked for', async () => {
        const reading = readRequest('ابحث عن «الله» ثم «غفور» ومشتقاتها بينهما 2 كلمات');
        const proposal = make({ type: 'between', value: 'الله', endValue: 'غفور', gapMode: 'exact', gapCount: 2 });
        const result = await chooseRoots(proposal, reading, tools);
        expect(roots(result)).toEqual([['غفور', 'غفر', 'asked']]);
        expect(result.proposal.blocks[0].rootWords[0].field).toBe('endValue');
        expect(proposal.blocks[0].rootWords).toBeUndefined();
    });

    it('keeps particles in a widened phrase', async () => {
        const reading = readRequest('ابحث عن «إن الله غفور» ومشتقاتها');
        const result = await chooseRoots(simpleProposal(reading), reading, tools);
        expect(roots(result)).toEqual([['غفور', 'غفر', 'asked']]);
    });

    it('chooses the root by itself only when the Quran lacks the text', async () => {
        const run = (text, block = {}) =>
            chooseRoots(make({ type: 'text', value: text, ...block }), readRequest('ابحث عن «' + text + '»'), tools);
        expect(await run('رحمة')).toBeNull();
        expect(await run('إن الله غفور')).toBeNull();
        expect(await run('موسى', { type: 'context', count: 2, direction: 'after' })).toBeNull();
        expect(await run('انترنت')).toBeNull();
        expect(roots(await run('الاستغفار'))).toEqual([['الاستغفار', 'غفر', 'absent']]);
        const literal = readRequest('ابحث عن «الاستغفار» دون مشتقاتها');
        expect(await chooseRoots(make({ type: 'text', value: 'الاستغفار' }), literal, tools)).toBeNull();
    });

    it('never widens an exclusion unless asked', async () => {
        const blocks = [{ type: 'text', value: 'علم' }, { type: 'exclude', choices: [{ value: 'الاستغفار' }] }];
        expect(await chooseRoots(make(...blocks), readRequest('ابحث عن «علم» واستبعد الآيات التي تحتوي «الاستغفار»'), tools)).toBeNull();
        const asked = readRequest('ابحث عن «علم» واستبعد الآيات التي تحتوي جذر «الاستغفار»');
        expect(roots(await chooseRoots(make(...blocks), asked, tools))).toEqual([['الاستغفار', 'غفر', 'asked']]);
        const all = askForRoots(readRequest('ابحث عن «علم» واستبعد الآيات التي تحتوي «الاستغفار»'), make(...blocks));
        expect(all.roots).toEqual([true, false]);
    });

    it('widens an exclusion that is written after a letter', async () => {
        const blocks = [{ type: 'letter', value: 'ن', letterMode: 'specific' }, { type: 'exclude', choices: [{ value: 'رحمة' }] }];
        const reading = { quotes: ['ن', 'رحمة'], roots: [false, true], literal: false };
        const result = await chooseRoots(make(...blocks), reading, tools);
        expect(result.unsupported).toBe(false);
        expect(roots(result)).toEqual([['رحمة', 'رحم', 'asked']]);
    });

    it('refuses roots for parts of words', async () => {
        const proposal = make({ type: 'text', value: 'رحم', matchMode: 'starts' });
        expect(canChooseRoots(proposal)).toBe(false);
        expect((await chooseRoots(proposal, readRequest('كلمات تبدأ بـ «رحم» ومشتقاتها'), tools)).unsupported).toBe(true);
    });
});
