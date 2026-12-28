/* The words that «كلمات من جذر» and «كلمات متقاربة» stand for, by their places in the root index and not their spelling. */
import { readFileSync } from 'node:fs';
import { all_ayat, QuranSearchBlocks } from '../../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../../src/app/core/quran-roots.mjs';
import { fillRelated } from '../../src/app/core/related-words.mjs';
import { rowOf } from './reference-search.mjs';

const index = new QuranRoots.RootIndex(JSON.parse(readFileSync(new URL('../../data/quran-roots.json', import.meta.url), 'utf8')));
const everyForm = index.roots.map((root, id) => ({ root, lemmas: index.details(id).lemmas }));
const formsOf = (root) => everyForm[index.rootId(root)].lemmas.flatMap((lemma) => lemma.forms);

// A few spellings belong to two roots, and some words of the index are two words of the text («يا قوم»).
// A search by spelling cannot tell them apart, so the made searches leave these roots out.
const owners = new Map();
for (const { root } of everyForm) for (const form of formsOf(root)) owners.set(form.text, (owners.get(form.text) ?? new Set()).add(root));
const plain = new Set(everyForm.map(({ root }) => root).filter((root) =>
    formsOf(root).every((form) => owners.get(form.text).size === 1 && form.occurrences.every((place) => !place.span))));

const rootAt = new Map();
for (const root of plain) for (const form of formsOf(root)) for (const place of form.occurrences) {
    const ayah = all_ayat[place.ayah];
    rootAt.set(ayah.sura_id + ':' + ayah.verse_id + ':' + place.token, root);
}
/** The roots of the words of one ayah. */
export const rootsOf = (place) => rowOf(all_ayat.find((ayah) => ayah.sura_id + ':' + ayah.verse_id === place)).tokens
    .map((token) => rootAt.get(token.place)).filter(Boolean);
const texts = new Map();

/** A test for the words that a root part, a root of «allRoots», a widened word or a related part stands for. */
export function words(block) {
    if (block.root) return (token) => rootAt.get(token.place) === block.root;
    if (!texts.has(block.query)) texts.set(block.query, new Set(block.query.match(/[\u0621-\u0671]+/g)));
    return (token) => texts.get(block.query).has(token.text);
}

export function rootEntry(root) {
    return { value: root, root, lemmas: [], query: QuranRoots.formsQuery(formsOf(root)) };
}

export const lists = {
    root(token) {
        const root = token && rootAt.get(token.place);
        return root ? { ...QuranSearchBlocks.create('root'), ...rootEntry(root) } : null;
    },
    related(token) {
        if (!token) return null;
        const block = QuranSearchBlocks.create('related', token.text);
        fillRelated(block, index);
        // The word itself can be one that the group offers without choosing it, and a form can be two words («يا أرض»).
        return block.query && !/[\u0621-\u0671] [\u0621-\u0671]/.test(block.query) && words(block)(token) ? block : null;
    },
};
