import type { VerseRow } from './statistics-data';

type Range = number | [number, number];

export interface TopicCatalog {
    version: number;
    source: {title: string; author: string; reviewer: string; data: string; license: string};
    chapters: {id: number; title: string}[];
    topics: {id: number; chapter: number; title: string; refs: Record<string, Range[]>}[];
}

export interface SurahTopic {
    id: number;
    chapter: number;
    title: string;
    verseIds: number[];
}

export interface SurahChapter {
    id: number;
    title: string;
    ayahCount: number;
}

export interface SurahTopics {
    topics: SurahTopic[];
    chapters: SurahChapter[];
    byVerse: Map<number, SurahTopic[]>;
}

export interface TopicFilter {
    chapter: number | null;
    topics: number[];
    all: boolean;
    search: string;
}

export const noTopicFilter: TopicFilter = {chapter: null, topics: [], all: false, search: ''};

/**
 * The topics of one surah, most frequent first, and those of each of its ayat.
 * The last chapter names whom a passage addresses in very broad terms, so it follows the specific topics.
 */
export function surahTopics(catalog: TopicCatalog, surah: number): SurahTopics {
    const byVerse = new Map<number, SurahTopic[]>();
    const topics: SurahTopic[] = [];
    for (const {id, chapter, title, refs} of catalog.topics) {
        const verseIds = (refs[surah] ?? []).flatMap((ref) => {
            const [from, to] = Array.isArray(ref) ? ref : [ref, ref];
            return Array.from({length: to - from + 1}, (_, index) => from + index);
        });
        if (!verseIds.length) continue;
        const topic = {id, chapter, title, verseIds};
        topics.push(topic);
        for (const verseId of verseIds) byVerse.set(verseId, [...byVerse.get(verseId) ?? [], topic]);
    }
    const general = catalog.chapters.at(-1)?.id;
    topics.sort((a, b) => Number(a.chapter === general) - Number(b.chapter === general)
        || b.verseIds.length - a.verseIds.length || a.id - b.id);
    const chapters = catalog.chapters.map(({id, title}) => ({
        id, title,
        ayahCount: new Set(topics.filter((topic) => topic.chapter === id).flatMap((topic) => topic.verseIds)).size,
    })).filter((chapter) => chapter.ayahCount);
    return {topics, chapters, byVerse};
}

/** Read a filter from a saved link, leaving out what this surah does not have. */
export function readTopicFilter(value: unknown, surah: SurahTopics): TopicFilter {
    const state = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const chapter = surah.chapters.some(({id}) => id === state['chapter']) ? state['chapter'] as number : null;
    const ids = Array.isArray(state['topics']) ? state['topics'] : [];
    return {
        chapter,
        topics: surah.topics.filter((topic) => ids.includes(topic.id) && (!chapter || topic.chapter === chapter)).map(({id}) => id),
        all: state['all'] === true,
        search: typeof state['search'] === 'string' ? state['search'].slice(0, 100) : '',
    };
}

/** Letters only, so that harakat and hamza forms do not matter while typing. */
function searchKey(text: string): string {
    return text.normalize('NFC').replace(/[^\u0621-\u063A\u0641-\u064A]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
}

export function listedTopics(surah: SurahTopics, filter: TopicFilter): SurahTopic[] {
    const words = filter.search.split(/\s+/).map(searchKey).filter(Boolean);
    return surah.topics.filter((topic) => (!filter.chapter || topic.chapter === filter.chapter)
        && words.every((word) => searchKey(topic.title).includes(word)));
}

export function filteredVerses(verses: VerseRow[], surah: SurahTopics, filter: TopicFilter): VerseRow[] {
    if (!filter.topics.length && !filter.chapter) return verses;
    return verses.filter((verse) => {
        const topics = surah.byVerse.get(verse.verse_id) ?? [];
        const has = (id: number) => topics.some((topic) => topic.id === id);
        if (!filter.topics.length) return topics.some((topic) => topic.chapter === filter.chapter);
        return filter.all ? filter.topics.every(has) : filter.topics.some(has);
    });
}
