import { QuranSearchBlocks, QuranSearchLink } from '../core/quran-engine.mjs';

/** A search of the whole Quran for a word, or for a phrase, with the same spelling. */
export function wordSearchLink(text: string): string {
    const block = {...QuranSearchBlocks.create('text'), value: text, matchMode: text.includes(' ') ? 'phrase' : 'whole'};
    return '#!/search?q=' + QuranSearchLink.encode({s: QuranSearchBlocks.compile([block]).query, qb: JSON.stringify([block])});
}
