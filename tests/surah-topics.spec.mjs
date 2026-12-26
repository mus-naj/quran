import { readFileSync } from 'node:fs';
import { all_ayat, all_suwar } from '../src/app/core/quran-engine.mjs';
import {
    filteredVerses, listedTopics, noTopicFilter, readTopicFilter, surahTopics,
} from '../src/app/statistics/surah-topics.ts';

const catalog = JSON.parse(readFileSync(new URL('../data/quran-topics.json', import.meta.url), 'utf8'));
const versesOf = (surah) => all_ayat.filter((verse) => verse.sura_id === surah);
const idOf = (title) => catalog.topics.find((topic) => topic.title === title).id;
const ids = (surah, filter) => filteredVerses(versesOf(surah), surahTopics(catalog, surah), { ...noTopicFilter, ...filter })
    .map((verse) => verse.verse_id);

describe('Topics of the ayat of a surah', () => {
    it('has a chapter, a distinct title and only existing ayat for every topic', () => {
        const chapters = new Set(catalog.chapters.map(({ id }) => id));
        const known = new Set(all_ayat.map((verse) => verse.sura_id + ':' + verse.verse_id));
        const covered = new Set();
        expect(new Set(catalog.topics.map(({ chapter, title }) => chapter + title)).size).toBe(catalog.topics.length);
        for (const { id } of all_suwar.map(({ order }) => ({ id: order }))) {
            for (const topic of surahTopics(catalog, id).topics) {
                expect(chapters.has(topic.chapter)).withContext(topic.title).toBeTrue();
                expect(new Set(topic.verseIds).size).toBe(topic.verseIds.length);
                topic.verseIds.forEach((verse) => covered.add(id + ':' + verse));
            }
        }
        expect([...covered].every((verse) => known.has(verse))).toBeTrue();
        expect(covered.size).toBe(all_ayat.length);
    });

    it('has the tafsir of every ayah as its reference', () => {
        for (const { order } of all_suwar) {
            const texts = JSON.parse(readFileSync(new URL(`../data/tafsir-muyassar/${order}.json`, import.meta.url), 'utf8'));
            expect(texts.length).withContext('surah ' + order).toBe(versesOf(order).length);
            expect(texts.every((text) => typeof text === 'string' && text.trim())).toBeTrue();
        }
    });

    it('covers whole passages', () => {
        const uhud = surahTopics(catalog, 3).topics.find(({ title }) => title === 'غزوة أحد');
        expect(uhud.verseIds.length).toBe(20);
        expect(uhud.verseIds).toContain(140);
        expect(uhud.verseIds).not.toContain(123);
        expect(ids(105, { topics: [idOf('قصص أخرى')] })).toEqual([1, 2, 3, 4, 5]);
    });

    it('shows ayat of any chosen topic or only those of all of them', () => {
        const topics = [idOf('الربا'), idOf('النار وعذابها')];
        const any = ids(2, { topics });
        const all = ids(2, { topics, all: true });
        expect(all).toContain(275);
        expect(any.length).toBeGreaterThan(all.length);
        expect(ids(2, {}).length).toBe(286);
    });

    it('filters by chapter and searches titles without harakat or hamza', () => {
        const surah = surahTopics(catalog, 3);
        const jihad = catalog.chapters.find(({ title }) => title === 'الجهاد والسلم').id;
        expect(ids(3, { chapter: jihad })).toContain(121);
        expect(ids(3, { chapter: jihad })).not.toContain(1);
        expect(listedTopics(surah, { ...noTopicFilter, search: 'غزوة احد' }).map(({ title }) => title)).toEqual(['غزوة أحد']);
    });

    it('reads a saved filter and drops what the surah does not have', () => {
        const surah = surahTopics(catalog, 3);
        const uhud = idOf('غزوة أحد');
        expect(readTopicFilter({ topics: [uhud, idOf('قصة يوسف عليه السلام'), 'x'], all: true, chapter: 99999 }, surah))
            .toEqual({ chapter: null, topics: [uhud], all: true, search: '' });
        expect(readTopicFilter(undefined, surah)).toEqual(noTopicFilter);
        expect(readTopicFilter('broken', surah)).toEqual(noTopicFilter);
    });
});
