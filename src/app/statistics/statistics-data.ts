import { highlightRanges } from '../core/quran-engine.mjs';

// Count the letters and tokens of the bundled, numbered ayat.
export type Marks = 'ignore' | 'keep';
export type Metric = 'words' | 'letters';

export interface StatisticsAyah {
    sura_id: number;
    verse_id: number;
    text: string;
}

interface Token {
    text: string;
    start: number;
    end: number;
}

export interface WordRow {
    key: string;
    count: number;
    verseIds: number[];
}

export interface LetterRow {
    letter: string;
    count: number;
    percentage: number;
}

export interface VerseRow extends StatisticsAyah {
    tokens: Token[];
    wordCount: number;
    letterCount: number;
}

export interface Statistics {
    verses: VerseRow[];
    words: WordRow[];
    letters: LetterRow[];
    ayahCount: number;
    totalWords: number;
    totalLetters: number;
    distinctWords: number;
    singletons: number;
    averageWords: number;
    maxWords: number;
    minWords: number;
    longest: VerseRow[];
    shortest: VerseRow[];
}

function letters(text: string): string[] {
    return text.normalize('NFC').match(/[\u0621-\u063A\u0641-\u064A\u0671]/gu) ?? [];
}

export function wordKey(word: string, marks: Marks): string {
    return marks === 'keep' ? word.normalize('NFC') : letters(word).join('');
}

function tokens(text: string): Token[] {
    const words = /[\u0621-\u063A\u0641-\u064A\u0671][\u0621-\u063A\u0641-\u065F\u0670\u0671]*/gu;
    return Array.from(text.matchAll(words), (match) => ({
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
    }));
}

export function calculateStatistics(ayat: readonly StatisticsAyah[], surahId: number, marks: Marks): Statistics {
    const wordCounts = new Map<string, {count: number; verseIds: Set<number>}>();
    const letterCounts = new Map<string, number>();
    let totalWords = 0;
    let totalLetters = 0;
    const verses = ayat.filter((ayah) => ayah.sura_id === surahId).map((ayah) => {
        const verseTokens = tokens(ayah.text);
        let letterCount = 0;
        for (const token of verseTokens) {
            const key = wordKey(token.text, marks);
            const word = wordCounts.get(key) ?? {count: 0, verseIds: new Set<number>()};
            word.count++;
            word.verseIds.add(ayah.verse_id);
            wordCounts.set(key, word);
            for (const letter of letters(token.text)) {
                letterCounts.set(letter, (letterCounts.get(letter) ?? 0) + 1);
                letterCount++;
            }
        }
        totalWords += verseTokens.length;
        totalLetters += letterCount;
        return {...ayah, tokens: verseTokens, wordCount: verseTokens.length, letterCount};
    });
    const words = Array.from(wordCounts, ([key, word]) => ({key, count: word.count, verseIds: [...word.verseIds]}))
        .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    const letterRows = Array.from(letterCounts, ([letter, count]) => ({
        letter, count, percentage: totalLetters ? 100 * count / totalLetters : 0,
    })).sort((a, b) => b.count - a.count || a.letter.localeCompare(b.letter));
    const lengths = verses.map((verse) => verse.wordCount);
    const maxWords = lengths.length ? Math.max(...lengths) : 0;
    const minWords = lengths.length ? Math.min(...lengths) : 0;
    return {
        verses,
        words,
        letters: letterRows,
        ayahCount: verses.length,
        totalWords,
        totalLetters,
        distinctWords: words.length,
        singletons: words.filter((word) => word.count === 1).length,
        averageWords: verses.length ? totalWords / verses.length : 0,
        maxWords,
        minWords,
        longest: verses.filter((verse) => verse.wordCount === maxWords),
        shortest: verses.filter((verse) => verse.wordCount === minWords),
    };
}

export interface Occurrence {
    sura_id: number;
    verse_id: number;
    count: number;
    html: string;
}

export function wordOccurrences(stats: Statistics, key: string, marks: Marks): Occurrence[] {
    return stats.verses.flatMap((verse) => {
        const matches = verse.tokens.filter((token) => wordKey(token.text, marks) === key);
        return occurrence(verse, matches.map(({start, end}) => [start, end]));
    });
}

function occurrence(verse: VerseRow, ranges: number[][]): Occurrence[] {
    if (!ranges.length) return [];
    return [{
        sura_id: verse.sura_id,
        verse_id: verse.verse_id,
        count: ranges.length,
        html: highlightRanges(verse.text, ranges),
    }];
}

export interface LetterSlice {
    key: string;
    label: string;
    count: number;
}

export function letterSlices(rows: readonly LetterRow[], limit: number): LetterSlice[] {
    const slices = rows.slice(0, limit).map((row) => ({key: row.letter, label: row.letter, count: row.count}));
    const rest = rows.slice(limit);
    if (rest.length) slices.push({key: 'other', label: 'بقية الحروف', count: rest.reduce((sum, row) => sum + row.count, 0)});
    return slices;
}

type VerseNumber = Pick<StatisticsAyah, 'verse_id'>;

export function diagramRange(verses: readonly VerseNumber[], start: unknown, end: unknown): [number, number] {
    if (!verses.length) return [0, 0];
    const low = verses[0].verse_id;
    const high = verses[verses.length - 1].verse_id;
    function clamp(value: unknown, fallback: number): number {
        if ((typeof value !== 'number' && typeof value !== 'string') || value === '' || !Number.isFinite(Number(value))) return fallback;
        return Math.max(low, Math.min(high, Math.round(Number(value))));
    }
    const a = clamp(start, low);
    const b = clamp(end, high);
    return [Math.min(a, b), Math.max(a, b)];
}

export function nearestVerse<T extends VerseNumber>(verses: readonly T[], value: number): T | null {
    return verses.reduce<T | null>((nearest, verse) =>
        !nearest || Math.abs(verse.verse_id - value) < Math.abs(nearest.verse_id - value) ? verse : nearest,
    null);
}

/** Every ayah as the keys of its words, in order. */
export interface Corpus {
    ayat: readonly StatisticsAyah[];
    keys: string[][];
    /** How often each word occurs in all the ayat, and in each surah. */
    words: Map<string, {count: number; surahs: Map<number, number>}>;
    totalWords: number;
}

export function readCorpus(ayat: readonly StatisticsAyah[], marks: Marks): Corpus {
    const words: Corpus['words'] = new Map();
    // Most words repeat, so each spelling is read once.
    const known = new Map<string, string>();
    let totalWords = 0;
    const keys = ayat.map((ayah) => tokens(ayah.text).map((token) => {
        const key = known.get(token.text) ?? wordKey(token.text, marks);
        known.set(token.text, key);
        const word = words.get(key) ?? {count: 0, surahs: new Map<number, number>()};
        word.count++;
        word.surahs.set(ayah.sura_id, (word.surahs.get(ayah.sura_id) ?? 0) + 1);
        words.set(key, word);
        totalWords++;
        return key;
    }));
    return {ayat, keys, words, totalWords};
}

/**
 * How much more often an item occurs in the surah than in the rest of the Quran (log-likelihood ratio, Dunning 1993).
 * It weighs both the ratio and the number of occurrences; it is negative when the item is rarer in the surah.
 */
export function distinctiveness(inSurah: number, inQuran: number, surahTotal: number, quranTotal: number): number {
    const share = inQuran / quranTotal;
    const outside = inQuran - inSurah;
    const term = (seen: number, expected: number) => seen ? seen * Math.log(seen / expected) : 0;
    const score = 2 * (term(inSurah, surahTotal * share) + term(outside, (quranTotal - surahTotal) * share));
    return inSurah >= surahTotal * share ? score : -score;
}

export interface SurahSummary {
    id: number;
    ayat: number;
    words: number;
    letters: number;
    average: number;
    /** Words that occur in no other surah. */
    exclusive: number;
}

export function surahSummaries(corpus: Corpus): SurahSummary[] {
    const rows = new Map<number, SurahSummary>();
    corpus.ayat.forEach((ayah, index) => {
        const row = rows.get(ayah.sura_id) ?? {id: ayah.sura_id, ayat: 0, words: 0, letters: 0, average: 0, exclusive: 0};
        row.ayat++;
        row.words += corpus.keys[index].length;
        row.letters += letters(ayah.text).length;
        rows.set(ayah.sura_id, row);
    });
    for (const {surahs} of corpus.words.values()) {
        if (surahs.size === 1) rows.get([...surahs.keys()][0])!.exclusive++;
    }
    for (const row of rows.values()) row.average = row.words / row.ayat;
    return [...rows.values()];
}

export interface Phrase {
    key: string;
    length: number;
    count: number;
    verseIds: number[];
}

/**
 * Phrases of three words or more that occur at least twice, each inside one ayah. A phrase that occurs only as part of
 * one longer phrase is left out: «آلاء ربكما تكذبان» adds nothing to «فبأي آلاء ربكما تكذبان».
 */
export function repeatedPhrases(corpus: Corpus, surahId: number): Phrase[] {
    type Place = [ayah: number, start: number];
    const surah = corpus.keys.flatMap((keys, index) => corpus.ayat[index].sura_id === surahId ? [index] : []);
    const read = ([ayah, start]: Place, length: number) => corpus.keys[ayah].slice(start, start + length).join(' ');
    let places: Place[] = surah.flatMap((ayah) => corpus.keys[ayah].map((_, start): Place => [ayah, start]));
    let previous = new Map<string, Phrase>();
    const phrases: Phrase[] = [];
    for (let length = 3; places.length; length++) {
        const groups = new Map<string, Place[]>();
        for (const place of places) {
            if (place[1] + length > corpus.keys[place[0]].length) continue;
            const key = read(place, length);
            const group = groups.get(key);
            if (group) group.push(place);
            else groups.set(key, [place]);
        }
        const current = new Map<string, Phrase>();
        places = [];
        for (const [key, group] of groups) {
            if (group.length < 2) continue;
            const verseIds = [...new Set(group.map(([ayah]) => corpus.ayat[ayah].verse_id))];
            current.set(key, {key, length, count: group.length, verseIds});
            places.push(...group);
            const words = key.split(' ');
            for (const part of [words.slice(1).join(' '), words.slice(0, -1).join(' ')]) {
                if (previous.get(part)?.count === group.length) previous.delete(part);
            }
        }
        phrases.push(...previous.values());
        previous = current;
    }
    return phrases.sort((a, b) => b.count - a.count || b.length - a.length || a.key.localeCompare(b.key));
}

/** Where a phrase starts in the words of one ayah. */
function phraseStarts(keys: readonly string[], phrase: readonly string[]): number[] {
    return keys.flatMap((_, start) => phrase.every((word, index) => keys[start + index] === word) ? [start] : []);
}

export function countPhrase(corpus: Corpus, phrase: string): number {
    const words = phrase.split(' ');
    return corpus.keys.reduce((sum, keys) => sum + phraseStarts(keys, words).length, 0);
}

export function phraseOccurrences(stats: Statistics, phrase: string, marks: Marks): Occurrence[] {
    const words = phrase.split(' ');
    return stats.verses.flatMap((verse) => {
        const starts = phraseStarts(verse.tokens.map((token) => wordKey(token.text, marks)), words);
        const ranges = starts.map((start) => [verse.tokens[start].start, verse.tokens[start + words.length - 1].end]);
        return occurrence(verse, ranges);
    });
}

/** The published root index: for every root its forms, each as [text, lemma, occurrences]. */
export interface RootData {
    roots: string[];
    forms: Array<Array<[text: string, lemma: number, places: Array<number | [place: number, extraTokens: number]>]>>;
}

export interface RootRow {
    root: string;
    count: number;
    quranCount: number;
    distinctiveness: number;
    /** Each written form in the surah with its count, the most frequent first. */
    forms: Array<{text: string; count: number}>;
    /** Positions in the ayah: verse, first word, last word. */
    places: Array<[verseId: number, first: number, last: number]>;
}

/** ayat: all the ayat in the order the index numbers them. */
export function surahRoots(data: RootData, ayat: readonly StatisticsAyah[], surahId: number): RootRow[] {
    let surahTotal = 0;
    let quranTotal = 0;
    const rows = data.roots.map((root, id): RootRow => {
        const places: RootRow['places'] = [];
        const forms = new Map<string, number>();
        let quranCount = 0;
        for (const [text, , occurrences] of data.forms[id]) {
            quranCount += occurrences.length;
            for (const packed of occurrences) {
                const [place, extra] = Array.isArray(packed) ? packed : [packed, 0];
                const ayah = ayat[Math.floor(place / 256)];
                if (ayah.sura_id !== surahId) continue;
                places.push([ayah.verse_id, place % 256, place % 256 + extra]);
                forms.set(text, (forms.get(text) ?? 0) + 1);
            }
        }
        surahTotal += places.length;
        quranTotal += quranCount;
        return {
            root, count: places.length, quranCount, distinctiveness: 0, places,
            forms: Array.from(forms, ([text, count]) => ({text, count})).sort((a, b) => b.count - a.count),
        };
    }).filter((row) => row.count);
    for (const row of rows) row.distinctiveness = distinctiveness(row.count, row.quranCount, surahTotal, quranTotal);
    return rows.sort((a, b) => b.count - a.count || a.root.localeCompare(b.root));
}

export function rootOccurrences(stats: Statistics, row: RootRow): Occurrence[] {
    return stats.verses.flatMap((verse) => occurrence(verse, row.places
        .filter(([verseId]) => verseId === verse.verse_id)
        .map(([, first, last]) => [verse.tokens[first].start, verse.tokens[last].end])));
}

export const QuranSurahStats = {letters, key: wordKey, tokens, calculate: calculateStatistics, occurrences: wordOccurrences};
export const QuranStatisticsCharts = {letterSlices, range: diagramRange, nearest: nearestVerse};
