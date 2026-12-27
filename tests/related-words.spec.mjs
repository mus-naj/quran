import { readFileSync } from 'node:fs';
import { planRequest, suggest } from '../src/app/assistant/assistant-phrases.mjs';
import { chooseGroup, chooseRoots } from '../src/app/assistant/assistant-roots.mjs';
import { all_ayat, QuranSearchBlocks, QuranSearchLink } from '../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';
import { completeRelated, fillRelated, groupsOf, hasRelated, lemmasOf, relatedGroups, relatedTo } from '../src/app/core/related-words.mjs';
import { createSearchState } from '../src/app/search/search-state.mjs';

const index = new QuranRoots.RootIndex(JSON.parse(readFileSync(new URL('../data/quran-roots.json', import.meta.url), 'utf8')));
const letters = (words) => words.map((word) => QuranRoots.normalizeWord(word.text ?? word));
const tools = { index, model: async () => fail('needs the root model') };

function open(q) {
    let written = q ? { q } : {};
    const vm = createSearchState({
        location: { read: () => written, write: (params) => (written = params), baseUrl: () => 'https://example.test/' },
        window: { setTimeout() {}, localStorage: { getItem: () => null, setItem() {} } },
    });
    if (q) vm.restoreLocation(written);
    return { vm, link: () => written.q };
}

describe('Related words', () => {
    it('name one word of the Quran each', () => {
        for (const { name, words } of relatedGroups)
            for (const word of words) {
                const roots = new Set(lemmasOf(word, index).map((lemma) => lemma.root));
                expect(roots.size).withContext(name + ': ' + word.entry).toBe(1);
            }
        expect(new Set(relatedGroups.map((group) => group.name)).size).toBe(relatedGroups.length);
        for (const { name, words } of groupsOf(index)) {
            expect(words.filter((word) => !word.optional).length).withContext(name).toBeGreaterThan(1);
            // Saved parts name the chosen words by their text.
            expect(new Set(words.map((word) => word.text)).size).withContext(name).toBe(words.length);
        }
    });

    it('find the words that the user asked for', () => {
        const [water] = relatedTo('الماء', index);
        expect(letters(water.words.filter((word) => word.chosen))).toEqual(jasmine.arrayContaining(['ماء', 'بحر', 'نهر', 'سحاب']));
        const [earth] = relatedTo('التراب', index);
        expect(letters(earth.words.filter((word) => word.chosen))).toEqual(jasmine.arrayContaining(['تراب', 'طين']));
    });

    it('understand prefixes, other forms and words outside the Quran', () => {
        const first = (word) => relatedTo(word, index)[0]?.name;
        for (const word of ['ماء', 'والبحر', 'النهر', 'الأنهار', 'محيط']) expect(first(word)).withContext(word).toBe('الماء ومصادره');
        expect(first('فرحين')).toBe('الفرح والسرور');
        expect(first('الرمال')).toBe('التراب والطين');
        for (const word of ['', '   ', 'الله', 'كمبيوتر']) expect(relatedTo(word, index)).withContext(word).toEqual([]);
        expect(hasRelated('الماء')).toBeTrue();
        expect(hasRelated('')).toBeFalse();
        expect(hasRelated('كمبيوتر')).toBeFalse();
    });

    it('are only offered for words of the Quran that have them', () => {
        const words = new Set(all_ayat.flatMap((ayah) => QuranRoots.siteTokens(ayah.text)).map((word) => word.replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g, '')));
        expect([...words].filter((word) => hasRelated(word) && !relatedTo(word, index).length)).toEqual([]);
        expect(completeRelated('', Infinity).filter((word) => !relatedTo(word, index).length)).toEqual([]);
    });

    it('choose a word with other meanings only when it was typed', () => {
        const eye = (typed) => relatedTo(typed, index).find((group) => group.name === 'الماء ومصادره').words.find((word) => word.text === 'عَيْن');
        expect(eye('الماء').chosen).toBeFalse();
        expect(eye('عين').chosen).toBeTrue();
        expect(relatedTo('عين', index)[0].name).toBe('أعضاء الجسم');
    });

    it('match exactly the ayat of the chosen words, alone and after another part', () => {
        for (const typed of ['الماء', 'التراب']) {
            const block = QuranSearchBlocks.create('related', typed);
            const [group] = fillRelated(block, index);
            const ayat = new Set(group.words.filter((word) => word.chosen).flatMap((word) => word.forms.flatMap((form) => form.occurrences.map((place) => place.ayah))));
            const { vm } = open();
            vm.queryBlocks = [block];
            vm.searchButtonClicked();
            expect(vm.builderError).toBe('');
            const found = vm.foundAyat.map((ayah) => all_ayat.findIndex((other) => other.sura_id === ayah.sura_id && other.verse_id === ayah.verse_id));
            expect(found).withContext(typed).toEqual([...ayat].sort((a, b) => a - b));
        }
    });

    it('are kept in links, with the words that were left out', () => {
        const block = QuranSearchBlocks.create('related', 'الماء');
        fillRelated(block, index, { groupName: 'الماء ومصادره', chosen: ['بَحْر', 'نَهَر'] });
        const { vm, link } = open();
        vm.queryBlocks = [QuranSearchBlocks.create('text', 'في'), { ...block, join: 'space' }];
        vm.searchButtonClicked();
        const again = open(link()).vm;
        expect(again.foundAyat.length).toBe(vm.foundAyat.length);
        expect(again.foundAyat.length).toBeGreaterThan(0);
        expect(again.queryBlocks[1]).toEqual(jasmine.objectContaining({ type: 'related', value: 'الماء', group: 'الماء ومصادره', lemmas: ['بَحْر', 'نَهَر'], query: block.query }));
        expect(QuranSearchLink.parameters({ q: link() }).s).toContain(block.query);
    });

    it('explain what is missing', () => {
        const error = (block) => QuranSearchBlocks.compile([block]).error;
        const block = QuranSearchBlocks.create('related');
        expect(error(block)).toContain('اكتب كلمة');
        fillRelated(Object.assign(block, { value: 'كمبيوتر' }), index);
        expect(error(block)).toContain('لا توجد كلمات متقاربة');
        fillRelated(Object.assign(block, { value: 'الماء' }), index, { groupName: 'الماء ومصادره', chosen: [] });
        expect(error(block)).toContain('اختر كلمة واحدة');
    });

    it('are asked for in the search box, alone and as a part', async () => {
        const run = async (request) => {
            const plan = planRequest(request);
            expect(plan?.proposal).withContext(request).toBeTruthy();
            return chooseRoots(plan.proposal, plan.reading, tools);
        };
        for (const request of ['ابحث عن كلمات متقاربة مع «الماء»', 'ابحث عن كلمات قريبة من «الماء»', 'ابحث عن كلمة «من» كاملة تتبعها كلمة متقاربة مع «الماء»',
            'آية تشتمل على كلمة متقاربة مع «الماء» و«الأرض»', 'ابحث عن كلمات متقاربة مع «الماء»، في سورة البقرة']) {
            const choice = await run(request);
            expect(choice.related.map((item) => item.group)).withContext(request).toEqual(['الماء ومصادره']);
            expect(QuranSearchBlocks.compile(choice.proposal.blocks).error).withContext(request).toBeUndefined();
        }
        expect((await run('ابحث عن كلمات متقاربة مع «كمبيوتر»')).unrelated).toBe('كمبيوتر');
        expect(planRequest('ابحث عن كلمات متقاربة مع «ماء البحر»').problem).toBeTruthy();
        const { proposal, related } = await run('ابحث عن كلمات متقاربة مع «الماء»');
        expect(related[0].groups).toContain('الشراب');
        const other = chooseGroup(proposal, 0, 'الشراب', index);
        expect(other.choice.group).toBe('الشراب');
        expect(other.proposal.blocks[0].query).not.toBe(proposal.blocks[0].query);
    });

    it('are offered while typing', () => {
        const texts = (request, caret) => suggest(request, caret, { index }).items.map((item) => item.text);
        expect(texts('الماء')).toContain('ابحث عن كلمات متقاربة مع «الماء»');
        expect(texts('كلمات متقاربة')).toContain('ابحث عن كلمات متقاربة مع «»');
        expect(texts('ابحث عن كلمات متقاربة مع «بح»', 'ابحث عن كلمات متقاربة مع «بح'.length)).toContain('ابحث عن كلمات متقاربة مع «بحر»');
        expect(completeRelated('السح', 5)).toContain('سحاب');
    });
});
