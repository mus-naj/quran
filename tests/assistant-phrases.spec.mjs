import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
    absentTexts, ayahParts, clauses, describeSearch, joinedParts, nextParts, planRequest, suggest, supportedPhrases,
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
    near: ['ماء', 'تراب', 'خوف'], roots: ['غفر', 'رحمة', 'ع ل م'], lemmas: ['رَحِيم'],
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
        if (kind === 'lemmas') return '«رَحِيم» أو «راحم»';
        if (kind === 'roots') return TEXTS.roots.slice(0, 2 + (round % 2)).map((value) => '«' + value + '»').join(' و');
        return '«' + TEXTS[kind][quote++ % 3] + '»';
    });
}

/** A word of the root that the request names. */
function lemmaOf(request) {
    const root = /من جذر «([^»]+)» بصيغة/.exec(request)?.[1];
    return root ? index.details(index.candidates(root).candidates[0].rootId).lemmas[0].lemma : 'رَحْمَة';
}

const plain = (value) => value.replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g, '');

/** The parts of a request with their roots, as they are searched for. */
async function searchOf(request) {
    const plan = planRequest(request);
    if (!plan?.proposal) return null;
    const choice = await chooseRoots(plan.proposal, plan.reading, { index, model: async () => ({ predict: () => [] }) });
    if (choice && (choice.missing.length || choice.unsupported || choice.repeated || choice.absentForm)) return null;
    return { ...plan.proposal, blocks: (choice ?? plan.proposal).proposal?.blocks ?? plan.proposal.blocks };
}

/** Every completion must be a request that is understood, once its missing texts are typed. */
const understood = new Set();
async function expectUnderstood(item, context) {
    if (understood.has(item.text)) return;
    understood.add(item.text);
    // Roots must differ, so each missing one gets a word of its own.
    const samples = ['عسل', 'النحل'];
    // «تتبعها» waits for its part.
    const ending = item.kind === 'next' ? '«رحمة»' : /سورة $/.test(item.text) ? 'البقرة' : '';
    const text = (item.text + ending).replace(/بصيغة «»/, 'بصيغة «' + lemmaOf(item.text) + '»').replace(/«\s*»/g, () => (/جذور «/.test(item.text) ? '«' + samples.pop() + '»' : '«رحمة»')).replace(/«([^\s»]+) »/g, '«$1 العالمين»');
    const letters = text.replace(/الحرف الاختياري «رحمة»/, 'الحرف الاختياري «ن»').replace(/الحرف «رحمة»/, 'الحرف «ن»')
        .replace(/العبارة الكاملة «رحمة»/, 'العبارة الكاملة «رب العالمين»').replace(/عبارة «رحمة»/, 'عبارة «رب العالمين»');
    const plan = planRequest(letters);
    // «آية تجمع جذور» and «كلمات متقاربة» compile once their words are found.
    const waits = plan?.proposal?.blocks.some((block) => ['allRoots', 'related'].includes(block.type));
    if (!plan || plan.problem || (!waits && QuranSearchBlocks.compile(plan.proposal.blocks).error)) {
        fail(context + ' → ' + item.text + ' : ' + (plan ? plan.problem : 'not understood'));
        return;
    }
    if (!plan.reading.roots.includes(true)) return;
    const choice = await chooseRoots(plan.proposal, plan.reading, { index, model: async () => fail('needs the root model: ' + item.text) });
    if (!choice || choice.missing.length || choice.unsupported || choice.repeated || QuranSearchBlocks.compile(choice.proposal.blocks).error) fail(context + ' → no root: ' + item.text);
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
            const roots = phrase.quotes.filter((kind) => kind === 'root').length + (phrase.quotes.includes('roots') ? 2 : 0);
            expect(plan?.reading.roots.filter(Boolean).length).withContext(phrase.say).toBe(roots);
            const choice = await chooseRoots(plan.proposal, plan.reading, { index });
            expect(choice.chosen.length).withContext(phrase.say).toBe(roots);
            expect(choice.missing).toEqual([]);
        }
    });

    it('plan an ayah with several roots', async () => {
        const run = async (request) => {
            const plan = planRequest(request);
            return plan?.proposal && chooseRoots(plan.proposal, plan.reading, { index, model: async () => ({ predict: () => [] }) });
        };
        const values = (choice) => choice.proposal.blocks[0].roots.map((entry) => entry.root);
        for (const request of ['ابحث عن آية تجمع جذور «مغفرة» و«رحمة»', 'ابحث عن آيات تجمع الجذرين «غ ف ر» و «ر ح م»',
            'ابحث عن آية فيها جذر «غفر» وجذر «رحم»', 'ابحث عن آيات فيها جذر «غفور» و جذر «رحيم»']) {
            const choice = await run(request);
            expect(choice?.proposal.blocks.map((block) => block.type)).withContext(request).toEqual(['allRoots']);
            expect(values(choice)).withContext(request).toEqual(['غفر', 'رحم']);
            expect(QuranSearchBlocks.compile(choice.proposal.blocks).error).withContext(request).toBeUndefined();
        }
        expect(values(await run('ابحث عن آية تجمع جذور «علم» و«حكم» و«عمل»'))).toEqual(['علم', 'حكم', 'عمل']);
        expect((await run('ابحث عن آية تجمع جذور «غفور» و«مغفرة»')).repeated).toEqual(['غفور', 'مغفرة']);
        expect((await run('ابحث عن آية تجمع جذور «غفور» و«الله»')).missing).toEqual(['الله']);
        for (const request of ['ابحث عن آية تجمع جذور «علم» و«علم»', 'ابحث عن آية تجمع جذور «علم» و«»', 'ابحث عن آية تجمع جذور «علم» و«غفور رحيم»',
            'ابحث عن آية تجمع جذور «علم» و«عمل»، مطابقة الخيارات كنهايات كلمات']) {
            expect(planRequest(request)?.problem).withContext(request).toBeTruthy();
            expect(planRequest(request)?.proposal).toBeNull();
        }
    });

    it('accept other digits, quotation marks and spellings', () => {
        const count = (request) => planRequest(request)?.proposal?.blocks[0].count;
        for (const request of ['اجمع ۳ كلمات بعد "ولكن"', 'إجمع 3 كلمات بعد “ولكن”.', 'اجمع  ३ كلمات بعد«ولكن»']) expect(count(request)).withContext(request).toBe(3);
    });

    it('leave every other wording to the model', () => {
        for (const request of ['ما حكم الربا', 'لا تبحث عن نص «الله»', 'اجمع 3 كلمات بعد «ولكن» أو قبلها', 'ابحث عن نص «الله',
            'اجمع -3 كلمات بعد «ولكن»', 'اجمع 1.5 كلمات بعد «ولكن»', 'ابحث عن كلمات من جذر', 'ابحث عن نص «الله» في سورة الفيلة'])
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
        expect(typed.text).toBe('ابحث عن «الله» في سورة الكوثر');
        typed = choose({ text: 'ابحث عن العبارة الكاملة «رب', caret: 27 }, 'رب');
        expect(choose(type(typed, 'العا'), 'رب العالمين').text).toBe('ابحث عن العبارة الكاملة «رب العالمين»');
    });

    it('separate the words of several roots', () => {
        const offered = (typed) => suggest(typed, typed.length, { index }).items.map((item) => item.text);
        expect(offered('آية تجمع جذور غفر ورحم')).toContain('ابحث عن آية تجمع جذور «غفر» و«رحم»');
        expect(offered('آية تجمع جذور خلف وعد')).toContain('ابحث عن آية تجمع جذور «خلف» و«وعد»');
        // A root is not offered twice.
        expect(offered('ابحث عن آية تجمع جذور «غفر» و«رح')).toContain('ابحث عن آية تجمع جذور «غفر» و«رحم»');
        expect(offered('ابحث عن آية تجمع جذور «غفر» و«غف')).not.toContain('ابحث عن آية تجمع جذور «غفر» و«غفر»');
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
        for (const item of suggest('الله غفور', 9, { index }).items) expect(item.text).toContain(item.kind === 'condition' ? 'الله غفور' : '«الله غفور»');
        for (const item of suggest('اجمع 7 كلمات', 12, { index }).items) expect(item.text).toContain('٧');
        for (const item of suggest('«الله» «غفور»', 13, { index }).items) expect(item.text).toMatch(/«الله».*«غفور»/);
        for (const item of suggest('رحمة في بداية الآية فقط', undefined, { index }).items) expect(item.text).toContain('في بداية الآية فقط');
        expect(suggest('ما حكم الربا', undefined, { index }).items).toEqual([]);
    });

    it('ask for the root index before offering roots', () => {
        const waiting = suggest('ابحث عن كلمات من جذر «صب');
        expect(waiting).toEqual({ items: [], needsRoots: true });
        expect(suggest('رحمة').needsRoots).toBe(true);
        expect(suggest('الله', undefined, { index }).items.some((item) => item.kind === 'phrase' && /جذر/.test(item.text))).toBe(false);
    });

    it('add conditions that keep the request supported', () => {
        const conditions = (request) => suggest(request, undefined, { index }).items.filter((item) => item.kind === 'condition');
        for (const phrase of supportedPhrases) {
            const request = fill(phrase.say);
            const offered = conditions(request);
            for (const label of ['في بداية الآية فقط', 'في نهاية الآية فقط', 'جمع النتائج دون الحركة الأخيرة', 'مطابقة البحث كله ككلمات كاملة'])
                expect(offered.some((item) => item.label === label)).withContext(request + ' ' + label).toBe(true);
            expect(offered.some((item) => /الخيارات/.test(item.label))).withContext(request).toBe(isList(phrase));
        }
        expect(conditions('ابحث عن نص «»')).toEqual([]);
        expect(conditions('ابحث عن نص «الله»، في بداية الآية فقط').some((item) => item.label === 'في بداية الآية فقط')).toBe(false);
    });
});

describe('A word typed by itself', () => {
    const block = (request) => planRequest(request)?.proposal?.blocks[0];

    it('is a request without quotation marks', () => {
        for (const [request, value] of [['رحمة', 'رحمة'], ['  غفور رحيم ', 'غفور رحيم'], ['ابحث عن رحمة', 'رحمة'], ['جِن', 'جِن'], ['الاستغفار', 'الاستغفار'],
            ['تتبعها الرادفة', 'تتبعها الرادفة']])
            expect([block(request)?.type, block(request)?.value, block(request)?.matchMode]).withContext(request).toEqual(['text', value, 'contains']);
        expect(planRequest('الحمد، في بداية الآية فقط').proposal.settings.searchFromBeginning).toBe(true);
    });

    it('is not guessed from the beginning of a phrase or from a question', () => {
        for (const request of ['متجاورتين', 'اجمع', 'ابحث', 'ما حكم الربا', 'كلمات بعد ولكن', 'abc', '٣'])
            expect(planRequest(request)).withContext(request).toBeNull();
    });
});

describe('«تتبعها»', () => {
    const search = async (request) => (await searchOf(request))?.blocks;
    const ayat = (blocks) => {
        const regex = getRegexPatternForString(QuranSearchBlocks.compile(blocks).query, { wordMatch: 'contains' });
        return all_ayat.filter((ayah) => (regex.lastIndex = 0, regex.test(ayah.text)));
    };
    const words = (ayah) => QuranRoots.siteTokens(ayah.text).map(plain);

    it('adds the word right after a word', async () => {
        const count = (first, second) => all_ayat.filter((ayah) => words(ayah).some((word, i, all) => first(word) && all[i + 1] !== undefined && second(all[i + 1]))).length;
        for (const [request, first, second] of [
            ['ابحث عن كلمة «رحمة» كاملة تتبعها كلمة «من»', (word) => word === 'رحمة', (word) => word === 'من'],
            ['رحمة تتبعها من', (word) => word === 'رحمة', (word) => word === 'من'],
            ['ابحث عن كلمات تبدأ بـ «است» يتبعها «في»', (word) => word.startsWith('است'), (word) => word === 'في'],
            ['ابحث عن نص «رحم» تتبعها كلمة تنتهي بـ «ن»', (word) => word.includes('رحم'), (word) => word.endsWith('ن')],
        ]) {
            const expected = count(first, second);
            expect(expected).withContext(request).toBeGreaterThan(0);
            expect(ayat(await search(request)).length).withContext(request).toBe(expected);
        }
    });

    it('can be repeated, with roots, ayah breaks and conditions', async () => {
        const blocks = await search('ابحث عن نص «الله» تتبعها كلمة من جذر «غفر» تتبعها كلمة «رحيم»');
        expect(blocks.filter((block) => block.type !== 'letters').map((block) => block.type)).toEqual(['text', 'root', 'text']);
        expect(ayat(blocks).length).toBeGreaterThan(0);
        expect((await search('ابحث عن كلمات من جذر «رحم» تتبعها «من»')).map((block) => block.type)).toEqual(['root', 'text']);
        const plan = planRequest('العالمين تتبعها فاصل آية ثم «الرحمن الرحيم»، في نهاية الآية فقط');
        expect(plan.proposal.blocks.map((block) => block.type)).toEqual(['text', 'ayahBreak', 'text']);
        expect(plan.proposal.settings.searchOnEnd).toBe(true);
        expect(describeSearch({ blocks })).not.toContain('لا حرف');
    });

    it('is a word of its own outside the quoted texts', () => {
        expect(planRequest('ابحث عن نص «تتبعها الرادفة»').proposal.blocks.length).toBe(1);
        expect(planRequest('ابحث عن نص «الله» تتبعها')?.problem).toBeTruthy();
        expect(planRequest('ابحث عن آية تجمع جذور «غفر» و«رحم» تتبعها «من»')?.problem).toBeTruthy();
        expect(planRequest('ابحث عن نص «الله» تتبعها ما حكم الربا')).toBeNull();
    });

    it('takes «كلمة» without a text as any word', async () => {
        for (const [bare, full] of [
            ['كلمة تتبعها كلمة من جذر «أله»', 'أي كلمة تتبعها كلمة من جذر «أله»'],
            ['ابحث عن كلمة تتبعها كلمة من جذر «أله»', 'ابحث عن كلمة غير محددة واحدة تتبعها كلمة من جذر «أله»'],
            ['ابحث عن نص «الله» تتبعها كلمة تتبعها «رحيم»', 'ابحث عن نص «الله» تتبعها أي كلمة تتبعها «رحيم»'],
            ['ابحث عن نص «الله» تتبعها كلمه', 'ابحث عن نص «الله» تتبعها كلمة غير محددة'],
            ['كلمة تتبعها «الله» في سورة البقرة', 'أي كلمة تتبعها «الله» في سورة البقرة'],
            ['كلمة، في بداية الآية فقط تتبعها «الله»', 'أي كلمة تتبعها «الله»، في بداية الآية فقط'],
            ['آية تشتمل على كلمة تتبعها «الله»', 'آية تشتمل على أي كلمة تتبعها «الله»'],
            ['آية تشتمل على «الله» تتبعها كلمة و«رحيم»', 'آية تشتمل على «الله» تتبعها أي كلمة و«رحيم»'],
        ]) {
            const found = await searchOf(bare);
            expect(found).withContext(bare).toBeTruthy();
            expect(found).withContext(bare).toEqual(await searchOf(full));
            expect(found.blocks.some((block) => block.type === 'word')).withContext(bare).toBe(true);
        }
        // Counted without the search: a word right before «الله» in the same ayah.
        const expected = all_ayat.filter((ayah) => words(ayah).indexOf('الله', 1) > 0).length;
        expect(expected).toBeGreaterThan(0);
        expect(ayat(await search('كلمة تتبعها «الله»')).length).toBe(expected);
    });

    it('keeps «كلمة» as a word of the Quran by itself or in quotation marks', async () => {
        for (const request of ['كلمة', 'ابحث عن كلمة', 'كلمة في سورة البقرة', 'ابحث عن كلمة «كلمة» كاملة تتبعها «ربك»', 'آية تشتمل على كلمة'])
            expect((await search(request))[0]).withContext(request).toEqual(jasmine.objectContaining({ type: 'text', value: 'كلمة' }));
        const next = suggest('كلمة', undefined, { index }).items.find((item) => item.label === 'تتبعها');
        expect(next.text).toBe('كلمة تتبعها ');
        expect((await search(next.text + '«الله»'))[0].type).toBe('word');
    });

    it('is offered after every complete request that something can follow', () => {
        const next = (request) => suggest(request, undefined, { index }).items.find((item) => item.kind === 'next');
        for (const request of ['رحمة', 'ابحث عن كلمة «رحمة» كاملة', 'اجمع ٣ كلمات بعد «ولكن»', 'ابحث عن كلمة «رحمة» كاملة تتبعها «من»'])
            expect(next(request)?.text).withContext(request).toMatch(/ تتبعها $/);
        expect(next('ابحث عن كلمة «رحمة» كاملة تت')?.text).toBe('ابحث عن كلمة «رحمة» كاملة تتبعها ');
        for (const request of ['', 'ابحث عن نص «', 'ابحث عن كلمة «رحمة» كاملة تتبعها '])
            expect(next(request)).withContext(request).toBeUndefined();
    });

    it('completes every next part while it is typed', async () => {
        for (const [start, parts, link] of [['ابحث عن كلمة «الله» كاملة تتبعها ', nextParts, 'تتبعها '], ['آية تشتمل على «الله» تليها آية تشتمل على ', ayahParts, 'تليها آية تشتمل على '], ['الآية تحتوي على «الله» و', ayahParts, 'و'], ['ابحث عن نص «الله» تتصل بها ', joinedParts, 'تتصل بها '], ['ابحث عن نص «الله» ', clauses, '']]) {
            // «و» can begin a condition as well.
            const empty = suggest(start, undefined, { index }).items.filter((item) => link !== 'و' || item.kind === 'phrase');
            // «و» offers a text by itself too.
            if (link) expect(empty.length).toBe(parts.filter((part) => !part.later && !part.hidden).length + (link === 'و' ? 1 : 0));
            if (link) for (const item of empty) expect(item.label.startsWith(link)).toBe(true);
            const seen = new Set();
            for (const part of parts) {
                const request = start + fill(part.say);
                expect(planRequest(request)?.proposal).withContext(request).toBeTruthy();
                for (let end = start.length; end <= request.length; end++) {
                    const typed = request.slice(0, end);
                    if (seen.has(typed)) continue;
                    seen.add(typed);
                    for (const item of suggest(typed, undefined, { index }).items) {
                        expect(item.text.startsWith(start.trimEnd())).withContext(typed + ' → ' + item.text).toBe(true);
                        await expectUnderstood(item, typed);
                    }
                }
            }
        }
    });

    it('keeps the parts around the cursor', () => {
        const request = 'ابحث عن كلمة «رح» كاملة تتبعها «من»';
        const item = suggest(request, request.indexOf('رح') + 2, { index }).items.find((candidate) => candidate.label === 'رحمة');
        expect(item.text).toBe('ابحث عن كلمة «رحمة» كاملة تتبعها «من»');
    });
});

describe('Every option of the parts editor', () => {
    const covers = async (request, wanted, more = {}) => {
        const found = await searchOf(request);
        expect(found).withContext(request).toBeTruthy();
        if (!found) return;
        const { blocks, reference, settings } = found;
        expect(QuranSearchBlocks.compile(blocks).error).withContext(request).toBeUndefined();
        expect(blocks.some((block) => Object.entries(wanted).every(([key, value]) => JSON.stringify(block[key]) === JSON.stringify(value))))
            .withContext(request + ' ' + JSON.stringify(wanted)).toBe(true);
        expect({ ...reference, ...settings }).withContext(request).toEqual(jasmine.objectContaining(more));
    };
    /** A complete request for every phrase, part and joined part. */
    const all = [
        ...supportedPhrases.map((phrase) => fill(phrase.say)),
        ...nextParts.map((part) => 'ابحث عن كلمة «الله» كاملة تتبعها ' + fill(part.say)),
        ...joinedParts.map((part) => 'ابحث عن نص «الله» تتصل بها ' + fill(part.say)),
        ...ayahParts.map((part) => 'الآية تحتوي على ' + fill(part.say) + ' و' + fill(part.say)),
        ...ayahParts.map((part) => 'آية تشتمل على ' + fill(part.say) + ' تليها آية تشتمل على ' + fill(part.say)),
    ];

    it('has a phrase, alone and after «تتبعها»', () => {
        const combinations = [
            ...QuranSearchBlocks.types.map((type) => ({ type: type.value })),
            ...QuranSearchBlocks.ayahModes.map((mode) => ({ type: 'ayahBreak', ayahMode: mode.value })),
            ...QuranSearchBlocks.textModes.map((mode) => ({ type: 'text', matchMode: mode.value })),
            ...QuranSearchBlocks.gapModes.flatMap((mode) => ['ordered', 'either'].map((order) => ({ type: 'between', gapMode: mode.value, order }))),
            ...QuranSearchBlocks.symbols.flatMap((symbol) => ['only', 'before', 'after'].map((symbolMode) => ({ type: 'symbol', symbol: symbol.value, symbolMode }))),
            ...QuranSearchBlocks.repetitions.map((repetition) => ({ type: 'letters', repetition: repetition.value })),
            ...QuranSearchBlocks.marks.flatMap((mark) => [false, true].flatMap((shadda) => [false, true].map((letterOptional) => (
                { type: 'letter', letterMode: 'specific', mark: mark.value, shadda, letterOptional })))),
            ...QuranSearchBlocks.marks.flatMap((mark) => [false, true].filter((shadda) => mark.value || shadda).map((shadda) => ({ type: 'letter', letterMode: 'any', mark: mark.value, shadda }))),
            ...['before', 'after'].map((direction) => ({ type: 'context', direction })),
            ...['verse', 'word'].map((scope) => ({ type: 'exclude', scope })),
        ];
        for (const [name, requests, without] of [['alone', all.slice(0, supportedPhrases.length), []],
            // Conditions on the whole ayah are clauses.
            ['next', all.slice(supportedPhrases.length, supportedPhrases.length + nextParts.length)
                .concat('ابحث عن كلمة «الله» كاملة تليها آية تشتمل على «رحمة»', 'آية تشتمل على «الله» و«رحمة»'), ['exclude', 'allRoots', 'root']]]) {
            const blocks = requests.flatMap((request) => planRequest(request)?.proposal?.blocks ?? [])
                .concat(name === 'alone' ? [{ type: 'root' }] : []);
            for (const wanted of combinations.filter(({ type }) => !without.includes(type)))
                expect(blocks.some((block) => Object.entries(wanted).every(([key, value]) => block[key] === value))).withContext(name + ' ' + JSON.stringify(wanted)).toBe(true);
        }
    });

    it('can join a part to the word before it', async () => {
        await covers('ابحث عن نص «عل» تتصل بها الحرف «م» مع كسرة', { type: 'letter', value: 'م', mark: 'ِ', join: 'attached' });
        await covers('عل تتصل بها حرف واحد مجهول بالضبط تتصل بها نهاية الكلمة «ن» تتبعها «الله»', { type: 'letters', repetition: 'one', join: 'attached' });
        expect(planRequest('ابحث عن كلمة «الله» كاملة تتصل بها «م»').problem).toContain('كلمة كاملة');
        const joined = suggest('ابحث عن كلمة «الله» كاملة', undefined, { index }).items.map((item) => item.label);
        expect(joined).toContain('تتبعها');
        expect(joined).not.toContain('تتصل بها');
    });

    it('can choose the words of a root', async () => {
        await covers('ابحث عن كلمات من جذر «رحم» بصيغة «رَحِيم» أو «راحم»', { type: 'root', root: 'رحم', lemmas: ['رَحِيم', 'راحِم'] });
        await covers('ابحث عن كلمة «الله» كاملة تتبعها كلمة من جذر «غفر» بصيغة «غفور»', { type: 'root', root: 'غفر' });
        expect(await searchOf('ابحث عن كلمات من جذر «رحم» بصيغة «كتاب»')).toBeNull();
        const offered = suggest('ابحث عن كلمات من جذر «رحم» بصيغة «رَحِيم» أو «', undefined, { index }).items.map((item) => item.label);
        expect(offered).toContain('رَحْمَة');
        expect(offered).not.toContain('رَحِيم');
    });

    it('can widen words to their roots in a next part', async () => {
        await covers('ابحث عن كلمة «الله» كاملة تتبعها كلمة «غفور» ومشتقاتها', { type: 'root', root: 'غفر' });
        await covers('اجمع ٣ كلمات بعد «صبر» مع المشتقات', { type: 'context' });
        expect((await searchOf('اجمع ٣ كلمات بعد «صبر» مع المشتقات')).blocks[0].rootWords.length).toBe(1);
    });

    it('can limit any request to a surah, an ayah, or whole words', async () => {
        for (const request of all.filter((candidate) => !/سورة/.test(candidate))) {
            await covers(request + '، في سورة البقرة', {}, { surah: 2, ayah: null });
            await covers(request + '، في سورة آل عمران آية ٨', {}, { surah: 3, ayah: 8 });
        }
        await covers('رحمة في الآية رقم ٥، في نهاية الآية فقط', { type: 'text' }, { surah: null, ayah: 5, searchOnEnd: true });
        for (const [label, wordMatch] of [['ككلمات كاملة', 'whole'], ['من بداية كلمة', 'starts'], ['حتى نهاية كلمة', 'ends']])
            await covers('رحمة تتبعها من، مطابقة البحث كله ' + label, { type: 'text' }, { wordMatch });
        for (const request of ['رحمة في سورة الكوثر آية ٤', 'رحمة في سورة ١١٥', 'رحمة في الآية رقم ٢٨٧', 'رحمة في سورة البقرة في سورة النساء'])
            expect(planRequest(request)?.problem).withContext(request).toBeTruthy();
        expect(suggest('رحمة في سورة ', undefined, { index }).items.length).toBe(114);
    });

    it('can limit any request to the last ayah of a surah, or of every surah', async () => {
        for (const request of all.filter((candidate) => !/سورة/.test(candidate)))
            await covers(request + '، في الآية الأخيرة', {}, { surah: null, ayah: 'last' });
        for (const place of ['في الآية الأخيرة', 'في الايه الاخيره', 'في آخر آية', 'في اخر اية من السورة', 'في الآية الأخيرة من كل سورة'])
            await covers('رحمة ' + place, { type: 'text', value: 'رحمة' }, { surah: null, ayah: 'last' });
        for (const place of ['في سورة البقرة الآية الأخيرة', 'في سورة البقرة، في الآية الأخيرة', 'في الآية الأخيرة من سورة البقرة', 'في آخر آية في سورة ٢', 'في سورة البقرة آخر آية'])
            await covers('رحمة ' + place, { type: 'text', value: 'رحمة' }, { surah: 2, ayah: 'last' });
        await covers('رحمة في الآية الأخيرة واستبعد الآيات التي تحتوي «كفر»، في نهاية الآية فقط', { type: 'exclude' }, { ayah: 'last', searchOnEnd: true });
        for (const request of ['رحمة في الآية الأخيرة في الآية رقم ٥', 'رحمة في سورة البقرة آية ٥ في الآية الأخيرة', 'رحمة في الآية الأخيرة في سورة البقرة في سورة النساء'])
            expect(planRequest(request)?.problem).withContext(request).toBeTruthy();
        const labels = (typed) => suggest(typed, undefined, { index }).items.map((item) => item.label);
        for (const typed of ['رحمة في الآ', 'رحمة في الآية', 'رحمة في الآية الأخ', 'رحمة في سورة البقرة'])
            expect(labels(typed)).withContext(typed).toContain('في الآية الأخيرة');
        for (const [typed, label] of [['الله في الآ', 'في الآية الأخيرة'], ['الله في سو', 'في سورة …']])
            expect(suggest(typed, undefined, { index }).items.find((item) => item.label === label)?.text).withContext(typed).toMatch(/^الله، في (?:الآية الأخيرة|سورة )$/);
        expect(labels('رحمة في سورة البقرة آية ٥')).not.toContain('في الآية الأخيرة');
        expect(describeSearch(await searchOf('رحمة في الآية الأخيرة'))).toContain('في الآية الأخيرة من السورة');
    });

    it('can exclude words from any request, and require roots', async () => {
        for (const request of all.filter((candidate) => !/جذور/.test(candidate))) {
            await covers(request + ' واستبعد الآيات التي تحتوي «كفر» أو «ظلم»، مطابقة الخيارات كبدايات كلمات',
                { type: 'exclude', scope: 'verse', matchMode: 'starts', choices: [{ value: 'كفر' }, { value: 'ظلم' }] });
            await covers(request + ' واشترط أن تجمع الآية جذور «غفر» و«رحم»', { type: 'allRoots' });
        }
        const found = await searchOf('رحمة واستبعد الآيات التي تحتوي جذر «كفر» واستبعد الكلمات المطابقة التي تحتوي «ون» في سورة البقرة');
        expect(found.blocks.map((block) => [block.type, block.scope])).toEqual([['text', 'verse'], ['exclude', 'verse'], ['exclude', 'word']]);
        expect(found.blocks[1].rootWords[0].root).toBe('كفر');
        expect(found.reference.surah).toBe(2);
    });

    it('can look for two parts anywhere in an ayah and the next one', async () => {
        for (const request of ['آية تشتمل على «رحم» تليها آية تشتمل على «عذاب»', 'ابحث عن آية تشتمل على رحم تليها آية تشتمل على عذاب', 'رحم تليها آية تشتمل على «عذاب»']) {
            const { blocks } = await searchOf(request);
            expect(blocks.map((block) => [block.type, block.value, block.matchMode])).withContext(request)
                .toEqual([['text', 'رحم', 'contains'], ['ayahBreak', '', 'contains'], ['text', 'عذاب', 'contains']]);
            expect(blocks[1].ayahMode).toBe('anywhere');
            expect(describeSearch({ blocks })).toBe('آية تشتمل على جزء من كلمة «رحم»، تليها آية تشتمل على جزء من كلمة «عذاب»');
        }
        const chain = await searchOf('آية تشتمل على كلمة من جذر «غفر» تليها آية تشتمل على كلمة «عذاب» تتبعها كلمة غير محددة تليها آية تشتمل على «الله»، في سورة البقرة');
        expect(chain.blocks.map((block) => block.type)).toEqual(['root', 'ayahBreak', 'text', 'word', 'ayahBreak', 'text']);
        expect(chain.reference.surah).toBe(2);
        for (const typed of ['آية', 'آية تش', 'آية تشتمل على', 'آيتين', 'تليها آية'])
            expect(suggest(typed, undefined, { index }).items.map((item) => item.label)).withContext(typed).toContain('آية تشتمل على «» تليها آية تشتمل على «»');
        // A root that was typed in full can still be chosen, which moves the cursor on.
        const root = 'ابحث عن كلمة «الله» كاملة تتبعها كلمة من جذر «غفر»';
        expect(suggest(root, root.length - 1, { index }).items.map((item) => item.label)).toContain('غفر');
        // The second text is next after the first one is chosen.
        const template = 'آية تشتمل على «رح» تليها آية تشتمل على «»';
        const chosen = suggest(template, template.indexOf('»'), { index }).items.find((item) => item.label === 'رحمة');
        expect(chosen.text).toBe('آية تشتمل على «رحمة» تليها آية تشتمل على «»');
        expect(chosen.caret).toBe(chosen.text.length - 1);
        expect(planRequest('ابحث عن آية تجمع جذور «غفر» و«رحم» تليها آية تشتمل على «الله»')?.proposal).toBeFalsy();
    });

    it('can look for several parts of one ayah, joined with «و»', async () => {
        const shape = (found) => found?.blocks.map((block) => block.type + (block.value ? ' ' + block.value : ''));
        for (const [request, wanted] of [
            ['الآية تحتوي على «رحمة» و «عذاب»', ['text رحمة', 'sameAyah', 'text عذاب']],
            ['ابحث عن آية تشتمل على رحمة وعذاب', ['text رحمة', 'sameAyah', 'text عذاب']],
            ['الآية تحتوي على «رحمة» و«عذاب» و«الله» وكلمة من جذر «غفر»', ['text رحمة', 'sameAyah', 'text عذاب', 'sameAyah', 'text الله', 'sameAyah', 'root غفر']],
            ['الآية تحتوي على كلمة «رحمة» ومشتقاتها وكلمة «عذاب»', ['root رحمة', 'sameAyah', 'text عذاب']],
            ['الآية تحتوي على «رحمة» و«عذاب» تليها آية تشتمل على «الله» و«غفور»', ['text رحمة', 'sameAyah', 'text عذاب', 'ayahBreak', 'text الله', 'sameAyah', 'text غفور']],
            ['الآية تحتوي على الحرف «ن» مع فتحة والحرف اختياري و«من»', ['letter ن', 'sameAyah', 'text من']],
            ['الآية تحتوي على «رحمة» و«عذاب» واشترط أن تجمع الآية جذور «علم» و«حكم»', ['text رحمة', 'sameAyah', 'text عذاب', 'allRoots']],
            ['الآية تحتوي على «رحمة» و «عذاب» بأي ترتيب وبينهما ٢ كلمات بالضبط', ['between رحمة']],
        ]) expect(shape(await searchOf(request))).withContext(request).toEqual(wanted);
        const labels = (typed) => suggest(typed, undefined, { index }).items.map((item) => item.label);
        for (const typed of ['آية', 'الآية', 'الآية تحتوي', 'الآية تحتوي على']) expect(labels(typed)).withContext(typed).toContain('الآية تحتوي على «» و«»');
        expect(labels('الآية تحتوي على «رحمة» و«عذاب»')[0]).toBe('و …');
        expect(labels('الآية تحتوي على «رحمة» و«عذاب» و')[0]).toBe('و«»');
        expect(labels('الآية تحتوي على «رحمة» و')).toContain('واستبعد الآيات التي تحتوي الكلمة «»');
        expect(labels('ابحث عن نص «رحمة»')).not.toContain('و …');
        expect(describeSearch(await searchOf('الآية تحتوي على «رحمة» و«عذاب»'))).toBe('آية تشتمل على جزء من كلمة «رحمة»، وجزء من كلمة «عذاب»');
    });

    it('is found by its name in the editor', () => {
        const labels = (typed) => suggest(typed, undefined, { index }).items.map((item) => item.label).join('\n');
        for (const [typed, wanted] of [['فاصل آية', /فاصل آية/], ['أحد هذه الخيارات', /الخيارات/], ['شرط استبعاد', /استبعد/], ['علامة قرآنية', /السجدة/],
            ['حرف وحركته', /الحرف/], ['حروف غير محددة', /حرف|حروف/], ['كلمة غير محددة', /غير محددة/], ['جمع كلمات', /اجمع|جمع/], ['المسافة بين عبارتين', /ثم/],
            ['رحمة في سو', /في سورة/], ['رحمة واستبعد', /واستبعد/], ['رحمة تتص', /تتصل بها/]])
            expect(labels(typed)).withContext(typed).toMatch(wanted);
    });
});

describe('A pair that the mushaf spells another way', function () {
    it('is a known request, and is not called absent', function () {
        for (const request of ['ابحث عن كلمة «فما» كاملة تتبعها كلمة «للذين»', 'فما للذين']) {
            const plan = planRequest(request);
            expect(absentTexts(plan)).withContext(request).toEqual([]);
            const { query } = QuranSearchBlocks.compile(plan.proposal.blocks);
            const regex = getRegexPatternForString(query, { wordMatch: 'contains' });
            const places = all_ayat.filter((ayah) => ayah.text.search(regex) >= 0).map((ayah) => ayah.sura_id + ':' + ayah.verse_id);
            expect(places).withContext(request).toEqual(['70:36']);
        }
    });
});
