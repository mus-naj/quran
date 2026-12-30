/* The statistics that compare a surah with the whole Quran, checked against counts made another way. */
import { readFileSync } from 'node:fs';
import { all_ayat, getRegexPatternForString, QuranSearchBlocks, QuranSearchLink } from '../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';
import { isFunctionWord } from '../src/app/statistics/function-words.mjs';
import {
    calculateStatistics, countPhrase, distinctiveness, phraseOccurrences, readCorpus, repeatedPhrases, rootOccurrences,
    surahRoots, surahSummaries,
} from '../src/app/statistics/statistics-data.ts';

const rootData = JSON.parse(readFileSync(new URL('../data/quran-roots.json', import.meta.url), 'utf8'));
const ayah = (sura_id, verse_id, text) => ({ sura_id, verse_id, text });
/** The words of an ayah split at spaces, without marks: not how the statistics read them. */
const plainWords = (text) =>
    text.split(/\s+/).map((word) => word.replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g, '')).filter(Boolean);
const searchCount = (value, matchMode) => {
    const { query } = QuranSearchBlocks.compile([{ ...QuranSearchBlocks.create('text'), value, matchMode }]);
    const pattern = new RegExp(getRegexPatternForString(query, {}), 'gu');
    return all_ayat.reduce((sum, { text }) => sum + (text.match(pattern) ?? []).length, 0);
};

describe('A surah compared with the whole Quran', () => {
    const corpus = readCorpus(all_ayat, 'ignore');
    const summaries = surahSummaries(corpus);

    it('counts every word in the Quran and in each surah like a plain split of the text', () => {
        const expected = new Map();
        for (const { sura_id, text } of all_ayat) {
            for (const word of plainWords(text)) {
                const surahs = expected.get(word) ?? new Map();
                surahs.set(sura_id, (surahs.get(sura_id) ?? 0) + 1);
                expected.set(word, surahs);
            }
        }
        expect(corpus.totalWords).toBe(77797);
        expect(corpus.words.size).toBe(expected.size);
        for (const [word, { count, surahs }] of corpus.words) {
            expect([...surahs]).withContext(word).toEqual([...(expected.get(word) ?? [])]);
            expect(count).withContext(word).toBe([...surahs.values()].reduce((sum, value) => sum + value, 0));
        }
        for (const { id, exclusive } of summaries) {
            expect(exclusive).withContext(id).toBe([...expected.values()].filter((surahs) => surahs.size === 1 && surahs.has(id)).length);
        }
    });

    it('gives the counts that the linked search finds', () => {
        const every = (step) => (_, index) => index % step === 0;
        for (const word of [...corpus.words.keys()].filter(every(150))) {
            expect(searchCount(word, 'whole')).withContext(word).toBe(corpus.words.get(word).count);
        }
        const marked = readCorpus(all_ayat, 'keep');
        for (const word of [...marked.words.keys()].filter(every(200))) {
            expect(searchCount(word, 'whole')).withContext(word).toBe(marked.words.get(word).count);
        }
        for (const id of [2, 26, 55]) {
            for (const { key } of repeatedPhrases(corpus, id).filter(every(8))) {
                expect(searchCount(key, 'phrase')).withContext(key).toBe(countPhrase(corpus, key));
            }
        }
    });

    it('summarises each surah as its own statistics do', () => {
        expect(summaries.length).toBe(114);
        for (const row of summaries) {
            const stats = calculateStatistics(all_ayat, row.id, 'ignore');
            expect([row.ayat, row.words, row.letters, row.average]).withContext(row.id)
                .toEqual([stats.ayahCount, stats.totalWords, stats.totalLetters, stats.averageWords]);
        }
    });

    it('finds every repeated phrase that no longer phrase replaces', () => {
        for (const id of [1, 12, 26, 55, 77, 109]) {
            const verses = all_ayat.filter((verse) => verse.sura_id === id).map((verse) => plainWords(verse.text));
            const counts = new Map();
            for (const words of verses) {
                for (let from = 0; from < words.length; from++) {
                    for (let to = from + 3; to <= words.length; to++) {
                        const key = words.slice(from, to).join(' ');
                        counts.set(key, (counts.get(key) ?? 0) + 1);
                    }
                }
            }
            const repeated = [...counts].filter(([, count]) => count > 1);
            const expected = repeated.filter(([key, count]) =>
                !repeated.some(([other, times]) => times === count && other !== key && (' ' + other + ' ').includes(' ' + key + ' ')));
            const found = repeatedPhrases(corpus, id);
            expect(found.map(({ key, count }) => key + count).sort()).withContext(id).toEqual(expected.map(([key, count]) => key + count).sort());
        }
        const [refrain] = repeatedPhrases(corpus, 55);
        expect([refrain.key, refrain.count]).toEqual(['فبأي آلاء ربكما تكذبان', 31]);
    });

    it('marks a phrase from its first word to its last one, over a pause mark', () => {
        const source = [ayah(1, 1, ' قَالَ رَبِّ ۖ إِنِّي وَقَالَ '), ayah(1, 2, ' قَالَ رَبِّ إِنِّي ')];
        const found = phraseOccurrences(calculateStatistics(source, 1, 'ignore'), 'قال رب إني', 'ignore');
        expect(found.map(({ verse_id, count }) => [verse_id, count])).toEqual([[1, 1], [2, 1]]);
        expect(found[0].html).toBe(" <span class='highlightedText'>قَالَ رَبِّ ۖ إِنِّي</span> وَقَالَ ");
    });

    it('scores what is frequent in the surah above what is frequent everywhere', () => {
        expect(distinctiveness(10, 100, 1000, 10000)).toBeCloseTo(0, 10);
        expect(distinctiveness(20, 100, 1000, 10000)).toBeGreaterThan(0);
        expect(distinctiveness(2, 100, 1000, 10000)).toBeLessThan(0);
        // 2 * (20 ln 2 + 80 ln(80/90))
        expect(distinctiveness(20, 100, 1000, 10000)).toBeCloseTo(8.88, 2);
    });
});

describe('The roots of a surah', () => {
    it('shares out every place of every root among the surahs', () => {
        const totals = new Map();
        for (let id = 1; id <= 114; id++) {
            for (const row of surahRoots(rootData, all_ayat, id)) {
                totals.set(row.root, (totals.get(row.root) ?? 0) + row.count);
                expect(row.forms.reduce((sum, form) => sum + form.count, 0)).toBe(row.count);
            }
        }
        rootData.roots.forEach((root, id) => {
            const all = rootData.forms[id].reduce((sum, form) => sum + form[2].length, 0);
            expect(totals.get(root)).withContext(root).toBe(all);
        });
    });

    it('marks the words of the root in their ayat', () => {
        const stats = calculateStatistics(all_ayat, 1, 'ignore');
        const row = surahRoots(rootData, all_ayat, 1).find(({ root }) => root === 'رحم');
        const found = rootOccurrences(stats, row);
        expect(row.count).toBe(4);
        expect(found.map(({ verse_id, count }) => [verse_id, count])).toEqual([[1, 2], [3, 2]]);
        expect(found[1].html.match(/<span class='highlightedText'>[^<]+/g).map((part) => part.split('>')[1])).toEqual(['الرَّحْمَٰنِ', 'الرَّحِيمِ']);
    });

    it('links to the same root on the roots page', () => {
        const index = new QuranRoots.RootIndex(rootData);
        for (const root of rootData.roots) {
            expect(index.candidates(Array.from(root).join(' ')).candidates[0]?.root).withContext(root).toBe(root);
        }
    });
});

describe('The hidden particles and pronouns', () => {
    it('hides them with what is joined to them, and keeps nouns, verbs and names', () => {
        for (const word of ['من', 'ولا', 'الذين', 'عليهم', 'فلهم', 'وإنا', 'أفلا', 'إني']) expect(isFunctionWord(word)).withContext(word).toBeTrue();
        for (const word of ['الله', 'قال', 'كان', 'موسى', 'أهل', 'ولي', 'وكيلا', 'كل']) expect(isFunctionWord(word)).withContext(word).toBeFalse();
    });

    it('hides only words that are nearly always without a root in the index', () => {
        const rooted = new Map();
        rootData.forms.flat().forEach(([, , places]) => places.forEach((packed) => {
            const [place, extra] = Array.isArray(packed) ? packed : [packed, 0];
            // «يَا قَوْمِ» is one entry of two words; its «يا» is a particle.
            if (!extra) rooted.set(place, true);
        }));
        const counts = new Map();
        all_ayat.forEach(({ text }, index) => plainWords(text).forEach((word, position) => {
            if (!isFunctionWord(word)) return;
            const count = counts.get(word) ?? { all: 0, rooted: 0 };
            count.all++;
            if (rooted.has(index * 256 + position)) count.rooted++;
            counts.set(word, count);
        }));
        const wrong = [...counts].filter(([, count]) => count.rooted > count.all / 4).map(([word]) => word);
        expect(wrong).toEqual([]);
    });
});

describe('The search links of the statistics', () => {
    it('keep a word and a phrase through the short link', () => {
        for (const [value, matchMode] of [['يوسف', 'whole'], ['فبأي آلاء ربكما تكذبان', 'phrase']]) {
            const block = { ...QuranSearchBlocks.create('text'), value, matchMode };
            const s = QuranSearchBlocks.compile([block]).query;
            const link = QuranSearchLink.encode({ s, qb: JSON.stringify([block]) });
            expect(QuranSearchLink.parameters({ q: link }).s).toBe(s);
        }
    });
});
