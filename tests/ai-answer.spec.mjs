import { readFileSync } from 'node:fs';
import { all_ayat, all_suwar } from '../src/app/core/quran-engine.mjs';
import { QuranQuestions } from '../src/app/core/quran-questions.mjs';
import { QuranRetrieval } from '../src/app/core/quran-retrieval.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';
import { readAnswer } from '../src/app/questions/ai/ai-answer.mjs';
import { createQuranTools, readRefs } from '../src/app/questions/ai/quran-tools.mjs';

const json = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));

describe('Quran search tools for the AI answer', function () {
    let corpus, roots, tafsir, tools, meaning;
    const call = async (name, args) => {
        const result = await tools.callTool({ name, arguments: args });
        return { ...result, text: result.content[0].text };
    };

    beforeAll(function () {
        corpus = QuranQuestions.createCorpus(all_ayat, all_suwar);
        roots = new QuranRoots.RootIndex(json('data/quran-roots.json'));
        tafsir = QuranRetrieval.createTermIndex(json('models/quran-questions-e5-v3/tafsir-terms.json'), all_ayat);
    });
    beforeEach(function () {
        meaning = async () => null;
        tools = createQuranTools({
            ayat: all_ayat, suwar: all_suwar, corpus,
            loadRoots: async () => roots, loadTafsir: async () => tafsir, rankByMeaning: (...args) => meaning(...args),
        });
    });

    it('describes every tool in the MCP shape', async function () {
        const { tools: list } = await tools.listTools();
        expect(list.map((tool) => tool.name)).toEqual(['search_by_meaning', 'search_text', 'search_root', 'get_ayat']);
        for (const tool of list) {
            expect(tool.inputSchema.type).toBe('object');
            expect(tool.inputSchema.required.every((name) => tool.inputSchema.properties[name])).toBeTrue();
        }
    });

    it('finds ayat on a topic with and without the meaning model', async function () {
        const result = await call('search_by_meaning', { query: 'حكم القمار' });
        expect(result.text).toContain('[5:90]');
        expect(tools.seen.has('5:90')).toBeTrue();
        meaning = async () => ['112:1'];
        expect((await call('search_by_meaning', { query: 'حكم القمار' })).text).toContain('[112:1]');
        expect((await call('search_by_meaning', { query: 'gambling' })).isError).toBeTrue();
    });

    it('counts exact words, respects harakat and falls back to a looser spelling', async function () {
        const whole = await call('search_text', { text: 'البعوضة', match: 'contains' });
        expect(whole.text).toContain('0 occurrences');
        expect((await call('search_text', { text: 'بعوضة' })).text).toContain('1 occurrences in 1 ayat');
        const any = await call('search_text', { text: 'دين' });
        const vowelled = await call('search_text', { text: 'دَيْنٍ' });
        expect(vowelled._meta.count).toBeLessThan(any._meta.count);
        expect(vowelled._meta.count).toBeGreaterThan(0);
        const loose = await call('search_text', { text: 'الانسان' });
        expect(loose.text).toContain('matched loosely');
        expect((await call('search_text', { text: 'الله', surah: 112 })).text).toContain('2 occurrences in 2 ayat');
    });

    it('treats search syntax in the text as plain text', async function () {
        expect((await call('search_text', { text: '.*' })).isError).toBeTrue();
        expect((await call('search_text', { text: '(الرحمن)+' }))._meta.summary).toBe('الرحمن');
    });

    it('lists the words of a root and pages through its ayat', async function () {
        const first = await call('search_root', { word: 'ر ح م', limit: 5 });
        expect(first.text).toContain('Root ر ح م');
        expect(first.text).toContain('continue with offset 5');
        const second = await call('search_root', { word: 'ر ح م', limit: 5, offset: 5 });
        expect(second.text).not.toContain('[1:1]');
    });

    it('reads ayat in context within one surah', async function () {
        expect((await call('get_ayat', { surah: 112, from: 1, to: 200 })).text.match(/\[112:\d]/g).length).toBe(4);
        expect((await call('get_ayat', { surah: 112, from: 9 })).isError).toBeTrue();
        expect((await call('get_ayat', { surah: 2, from: 1, to: 286 })).text).toContain('Continue from ayah 31');
    });

    it('rejects arguments outside the schema without failing the answer', async function () {
        for (const [name, args] of [
            ['search_text', null], ['search_text', {}], ['search_text', { text: 'الله', limit: 5000 }],
            ['search_text', { text: 'الله', match: 'regex' }], ['get_ayat', { surah: '2', from: 1 }],
            ['get_ayat', { surah: 2, from: 1, constructor: 1 }], ['delete_all', {}],
        ]) expect((await call(name, args)).isError).withContext(name).toBeTrue();
    });
});

describe('Reading the AI answer', function () {
    let corpus;
    const read = (text, seen, arriving) => readAnswer(text, { corpus, ayat: all_ayat, seen: new Set(seen), arriving });
    beforeAll(function () { corpus = QuranQuestions.createCorpus(all_ayat, all_suwar); });

    it('reads single, ranged and listed references in any digits', function () {
        expect(readRefs('2:183-185, ٩٧:١')).toEqual(['2:183', '2:184', '2:185', '97:1']);
    });

    it('puts the ayah text of the site under each paragraph', function () {
        const { points, removed } = read('Fasting was prescribed. [[2:183]]\n\n**Point** two [2:183], [[97:1]].', ['2:183', '97:1']);
        expect(points.map((point) => point.text)).toEqual(['Fasting was prescribed.', 'Point two.']);
        expect(points[0].verses[0].text).toBe(corpus.verse('2:183').text);
        expect(points[1].verses.map((verse) => [verse.ref, verse.repeated])).toEqual([['2:183', true], ['97:1', false]]);
        expect(removed).toBe(0);
    });

    it('removes references that no search returned', function () {
        const { points, removed } = read('نقطة [[2:255]] [[2:999]] [[1:1]]', ['1:1']);
        expect(points[0].verses.map((verse) => verse.ref)).toEqual(['1:1']);
        expect(removed).toBe(2);
    });

    it('keeps quoted ayat only when they are in the Quran', function () {
        const { points, removed } = read('قال ﴿قل هو الله أحد﴾ ثم ﴿هذا كلام ليس في القرآن﴾.', []);
        expect(points[0].text).toBe('قال ﴿قل هو الله أحد﴾ ثم.');
        expect(removed).toBe(1);
    });

    it('hides a citation that is still arriving', function () {
        expect(read('نقطة أولى [[2:18', [], true).points[0].text).toBe('نقطة أولى');
        expect(read('نقطة [1:1]', ['1:1'], false).points[0].verses.length).toBe(1);
    });
});
