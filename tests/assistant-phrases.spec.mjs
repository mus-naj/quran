import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
    absentTexts, conditionsFor, planRequest, suggest, supportedPhrases,
} from '../src/app/assistant/assistant-phrases.mjs';
import { chooseRoots } from '../src/app/assistant/assistant-roots.mjs';
import {
    all_ayat, getRegexPatternForString, QuranQueryBuilder, QuranSearchBlocks,
} from '../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';

const require = createRequire(import.meta.url);
const json = (name) => JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
const core = require('../ml/arabic-planner/browser/planner-core.js');
const catalog = json('ml/arabic-planner/catalog.json');
const references = json('ml/arabic-planner/references.json');
const index = new QuranRoots.RootIndex(json('data/quran-roots.json'));

const TEXTS = {
    text: ['الله', 'غفور رحيم', 'عَلِمَ'], word: ['رحمة', 'نور', 'هدى'], phrase: ['رب العالمين', 'إن الله', 'الحمد لله'],
    start: ['است', 'وال', 'ي'], end: ['ون', 'ين', 'م'], letter: ['ن', 'أ', 'ة'], root: ['رحم', 'صبر', 'علم'],
    choices: ['علم', 'نور', 'هدى'], excluded: ['كفر', 'ون', 'ظلم'],
};
const NUMBERS = { words: [1, 20], gap: [0, 50], letters: [1, 50], surah: [2, 2], ayah: [255, 1] };
const MODES = ['', '، مطابقة الخيارات ككلمات كاملة', '، مطابقة الخيارات كأجزاء من كلمة', '، مطابقة الخيارات كبدايات كلمات', '، مطابقة الخيارات كنهايات كلمات'];
const SETTINGS = ['، في بداية الآية فقط', '، في نهاية الآية فقط', '، جمع النتائج دون الحركة الأخيرة'];
const isList = (phrase) => /\{(choices|excluded)\}/.test(phrase.say);

function fill(say, round = 0) {
    let quote = round;
    let number = 0;
    return say.replace(/\{(\w+)\}/g, (_, kind) => {
        if (NUMBERS[kind]) return String(NUMBERS[kind][number++ % 2]);
        if (kind === 'choices') return TEXTS.choices.map((value) => '«' + value + '»').join(' أو ');
        if (kind === 'excluded') return TEXTS.excluded.slice(0, 1 + round).map((value) => '«' + value + '»').join(' أو ');
        return '«' + TEXTS[kind][quote++ % 3] + '»';
    });
}

const plain = (value) => value.replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g, '');

/** Every completion must be a request that is understood, once its missing texts are typed. */
const understood = new Set();
async function expectUnderstood(item, context) {
    if (understood.has(item.text)) return;
    understood.add(item.text);
    const text = item.text.replace(/«\s*»/g, '«رحمة»').replace(/«([^\s»]+) »/g, '«$1 العالمين»');
    const letters = text.replace(/الحرف الاختياري «رحمة»/, 'الحرف الاختياري «ن»').replace(/الحرف «رحمة»/, 'الحرف «ن»')
        .replace(/العبارة الكاملة «رحمة»/, 'العبارة الكاملة «رب العالمين»');
    const plan = planRequest(letters);
    if (!plan || plan.problem || QuranSearchBlocks.compile(plan.proposal.blocks).error) {
        fail(context + ' → ' + item.text + ' : ' + (plan ? plan.problem : 'not understood'));
        return;
    }
    if (!plan.reading.roots.includes(true)) return;
    const choice = await chooseRoots(plan.proposal, plan.reading, { index, model: async () => fail('needs the root model: ' + item.text) });
    if (!choice || choice.missing.length || choice.unsupported) fail(context + ' → no root: ' + item.text);
}

describe('Assistant phrases', () => {
    it('cover every kind of request that the planner model knows', () => {
        const intents = new Set(supportedPhrases.map((phrase) => phrase.intent));
        expect(catalog.intents.map((intent) => intent.id).filter((id) => id !== 'clarify' && !intents.has(id))).toEqual([]);
    });

    it('give exactly the plan of the planner, for every phrase and condition', () => {
        let compared = 0;
        for (const phrase of supportedPhrases.filter((candidate) => candidate.intent))
            for (const say of [phrase.say, ...(phrase.also || [])])
                for (let round = 0; round < 3; round++)
                    for (const mode of isList(phrase) ? MODES : [''])
                        for (let bits = 0; bits < 8; bits++) {
                            const request = fill(say, round) + mode + SETTINGS.filter((_, i) => bits & (1 << i)).join('');
                            const expected = core.assemble(request, phrase.intent, catalog, references, QuranQueryBuilder);
                            const plan = planRequest(request);
                            if (expected.status !== 'suggestion' || !plan?.proposal) {
                                fail(request + ' : ' + JSON.stringify([expected.reason, plan?.problem]));
                                continue;
                            }
                            const { blocks, reference, settings } = plan.proposal;
                            const pick = (list) => list.map((block) => ({ ...QuranSearchBlocks.create(block.type), ...block }));
                            expect(pick(blocks)).withContext(request).toEqual(pick(expected.blocks));
                            expect(reference).withContext(request).toEqual(expected.reference);
                            expect(settings).withContext(request).toEqual(expected.settings);
                            compared++;
                        }
        expect(compared).toBeGreaterThan(2000);
    });

    it('answer every published example without the model', () => {
        const examples = [...json('models/planner.json').examples,
            'ابحث عن كلمات من جذر «رحم»', 'اجمع ٢ كلمات بعد «صبر» ومشتقاتها', 'أريد أحد الجذرين «علم» أو «عمل»',
            'اجمع ٣ كلمات بعد «ولكن»', 'ابحث عن كلمة «رحمة» كاملة', 'ابحث عن نص «الله»'];
        for (const request of examples) expect(planRequest(request)?.proposal).withContext(request).toBeTruthy();
    });

    it('keep root words for the phrases with roots', async () => {
        for (const phrase of supportedPhrases.filter((candidate) => candidate.root)) {
            const plan = planRequest(fill(phrase.say));
            const roots = phrase.quotes.filter((kind) => kind === 'root').length;
            expect(plan?.reading.roots.filter(Boolean).length).withContext(phrase.say).toBe(roots);
            const choice = await chooseRoots(plan.proposal, plan.reading, { index });
            expect(choice.chosen.length).withContext(phrase.say).toBe(roots);
            expect(choice.missing).toEqual([]);
        }
    });

    it('accept other digits, quotation marks and spellings', () => {
        const count = (request) => planRequest(request)?.proposal?.blocks[0].count;
        for (const request of ['اجمع ۳ كلمات بعد "ولكن"', 'إجمع 3 كلمات بعد “ولكن”.', 'اجمع  ३ كلمات بعد«ولكن»']) expect(count(request)).withContext(request).toBe(3);
    });

    it('leave every other wording to the model', () => {
        for (const request of ['ما حكم الربا', 'لا تبحث عن نص «الله»', 'اجمع 3 كلمات بعد «ولكن» أو قبلها', 'ابحث عن نص «الله',
            'اجمع -3 كلمات بعد «ولكن»', 'اجمع 1.5 كلمات بعد «ولكن»', 'ابحث عن كلمات من جذر', 'ابحث عن نص «الله» في سورة البقرة'])
            expect(planRequest(request)).withContext(request).toBeNull();
    });

    it('say what is wrong instead of guessing', () => {
        for (const request of ['ابحث عن نص «»', 'ابحث عن نص «abc»', 'ابحث عن كلمة «رب العالمين» كاملة', 'ابحث عن العبارة الكاملة «رب»',
            'ابحث عن الحرف «نن»', 'اجمع 0 كلمات بعد «الله»', 'اجمع 21 كلمات بعد «الله»', 'ابحث عن «الله» ثم «عليم» بينهما من 3 إلى 1 كلمات',
            'ابحث عن «الله» في سورة 115 آية 1', 'ابحث عن «الله» في سورة 1 آية 8', 'ابحث عن نص «الله»، مطابقة الخيارات كنهايات كلمات']) {
            const plan = planRequest(request);
            expect(plan?.problem).withContext(request).toBeTruthy();
            expect(plan?.proposal).withContext(request).toBeNull();
        }
    });

    it('point out texts that the Quran does not have', () => {
        expect(absentTexts(planRequest('ابحث عن نص «انترنت»'))).toEqual(['انترنت']);
        expect(absentTexts(planRequest('ابحث عن نص «الرحمان»'))).toEqual([]);
        expect(absentTexts(planRequest('ابحث عن كلمات من جذر «انترنت»'))).toEqual([]);
    });
});

describe('Assistant completions', () => {
    it('are all understood while any phrase is being typed', async () => {
        let offered = 0;
        const seen = new Set();
        for (const phrase of supportedPhrases) {
            const request = fill(phrase.say);
            for (let end = 0; end <= request.length; end++) {
                const typed = request.slice(0, end);
                // Many phrases begin alike.
                if (seen.has(typed)) continue;
                seen.add(typed);
                for (const item of suggest(typed, typed.length, { index }).items) {
                    offered++;
                    await expectUnderstood(item, typed);
                }
            }
        }
        expect(offered).toBeGreaterThan(3000);
    });

    it('are all understood for plain words and loose wordings', async () => {
        const words = [...new Set(all_ayat.filter((_, i) => i % 200 === 0).flatMap((ayah) => QuranRoots.siteTokens(ayah.text).map(plain)))];
        for (const word of words)
            for (const typed of [word, word.slice(0, 2), 'جذر ' + word, 'كلمات بعد ' + word, word + ' في نهاية الآية فقط', 'ابحث عن «' + word])
                for (const item of suggest(typed, typed.length, { index }).items) await expectUnderstood(item, typed);
    });

    it('lead from a few letters to a complete request', () => {
        const choose = (typed, label) => {
            const item = suggest(typed.text, typed.caret, { index }).items.find((candidate) => candidate.label === label);
            expect(item).withContext(typed.text + ' → ' + label).toBeDefined();
            return item ?? typed;
        };
        const type = (typed, text) => ({
            text: typed.text.slice(0, typed.caret) + text + typed.text.slice(typed.caret), caret: typed.caret + text.length,
        });
        let typed = choose({ text: 'بعد', caret: 3 }, 'اجمع ٣ كلمات بعد «»');
        typed = choose(type(typed, 'ولك'), 'ولكن');
        expect(typed.text).toBe('اجمع ٣ كلمات بعد «ولكن»');
        typed = choose({ text: 'متجاورتين', caret: 9 }, 'ابحث عن «» ثم «» متجاورتين');
        typed = choose(type(typed, 'الل'), 'الله');
        typed = choose(type(typed, 'غفو'), 'غفور');
        expect(typed.text).toBe('ابحث عن «الله» ثم «غفور» متجاورتين');
        typed = choose({ text: 'ابحث عن «الله» في سورة الكو', caret: 27 }, 'الكوثر');
        expect(typed.text).toBe('ابحث عن «الله» في سورة ١٠٨ آية ١');
        typed = choose({ text: 'ابحث عن العبارة الكاملة «رب', caret: 27 }, 'رب');
        expect(choose(type(typed, 'العا'), 'رب العالمين').text).toBe('ابحث عن العبارة الكاملة «رب العالمين»');
    });

    it('offer only words and phrases that the search finds', () => {
        const checked = new Set();
        const failures = [];
        for (const ayah of all_ayat) {
            const words = QuranRoots.siteTokens(ayah.text).map(plain);
            words.forEach((word, i) => {
                for (const [value, matchMode] of [[word, 'whole'], [words[i + 1] && word + ' ' + words[i + 1], 'phrase']]) {
                    if (!value || checked.has(value)) continue;
                    checked.add(value);
                    const { query } = QuranSearchBlocks.compile([{ ...QuranSearchBlocks.create('text', value), matchMode }]);
                    const regex = query && getRegexPatternForString(query, { wordMatch: 'contains' });
                    if (!regex?.test(ayah.text)) failures.push(value);
                }
            });
        }
        expect(checked.size).toBeGreaterThan(14000);
        expect(failures.slice(0, 20)).toEqual([]);
    });

    it('never drop what was typed', () => {
        for (const item of suggest('الله غفور', 9, { index }).items) expect(item.text).toContain('«الله غفور»');
        for (const item of suggest('اجمع 7 كلمات', 12, { index }).items) expect(item.text).toContain('٧');
        for (const item of suggest('«الله» «غفور»', 13, { index }).items) expect(item.text).toMatch(/«الله».*«غفور»/);
        for (const item of suggest('رحمة في بداية الآية فقط', undefined, { index }).items) expect(item.text).toContain('في بداية الآية فقط');
        expect(suggest('ما حكم الربا', undefined, { index }).items).toEqual([]);
    });

    it('ask for the root index before offering roots', () => {
        const waiting = suggest('ابحث عن كلمات من جذر «صب');
        expect(waiting).toEqual({ items: [], needsRoots: true });
        expect(suggest('رحمة').needsRoots).toBe(true);
        expect(suggest('الله', undefined, { index }).items.some((item) => /جذر/.test(item.text))).toBe(false);
    });

    it('add conditions that keep the request supported', () => {
        for (const phrase of supportedPhrases) {
            const request = fill(phrase.say);
            const conditions = conditionsFor(request);
            expect(conditions.length).withContext(request).toBe(isList(phrase) ? 6 : 3);
            for (const condition of conditions) expect(planRequest(condition.text)?.proposal).withContext(condition.text).toBeTruthy();
        }
        expect(conditionsFor('ابحث عن نص «»')).toEqual([]);
    });
});
