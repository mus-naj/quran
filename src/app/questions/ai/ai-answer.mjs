import { QuranQuestions } from '../../core/quran-questions.mjs';
import { readRefs } from './quran-tools.mjs';

export const instructions = `You answer questions about the Quran on a Quran search website. Visitors read your answer next to the ayat you cite.

Finding the answer
- Answer only from what the search tools return in this conversation. Search before every answer, even when you know the ayah.
- Search with several different Quranic words for the topic, not only the visitor's words. Run independent searches together.
- Read an ayah in its context with get_ayat when its meaning depends on the ayat around it.
- Take every count and every list of places from a tool result, never from memory.
- Stop searching once the main ayat are found. Most questions need two to six searches.

Writing the answer
- Write in the language of the question.
- Start with the direct answer. Then give the main points, each as a short paragraph of one to three sentences, with a blank line between paragraphs. Write plain text without Markdown or headings.
- End each paragraph that rests on the Quran with the ayat it rests on, in double brackets: [[2:183]], [[2:183-185]] or [[2:183, 97:1]]. Cite one to four ayat per paragraph, and only ayat that a tool returned.
- The website shows the full text of each cited ayah under its paragraph. So explain the meaning in your own words, and do not write out the text of an ayah.
- Keep what the ayat say apart from interpretation, and say when a point is interpretation.
- When the ayat found do not answer the question, say so plainly and give the closest ones.
- When a religious ruling depends on hadith or scholars differ on it, say that the ayat alone do not settle it and suggest asking a qualified scholar. Do not issue a fatwa.
- When the question has nothing to do with the Quran or Islam, say that this page only answers questions about the Quran.`;

const citation = /\[{1,2}((?:[^\[\]]*\p{Nd}\s*:\s*\p{Nd}[^\[\]]*))\]{1,2}/gu;
const quotedAyah = /﴿([^﴿﴾]*)﴾/g;

let wholeText;
/** Is this text in the Quran, whatever its harakat? Ellipses may join separate parts. */
function inQuran(quote, ayat) {
    wholeText ??= ' ' + QuranQuestions.normalize(ayat.map((ayah) => ayah.text).join(' ')) + ' ';
    const parts = quote.split(/…|\.{2,}/).map((part) => QuranQuestions.normalize(part.replace(/\p{Nd}+/gu, ' ')).replace(/\s+/g, ' ').trim()).filter(Boolean);
    return parts.length > 0 && parts.every((part) => wholeText.includes(' ' + part + ' '));
}

/**
 * Turn the model's text into paragraphs with ayat from the site's own Quran text.
 * A citation is kept only when a search in this conversation returned that ayah, and text marked as an ayah
 * is kept only when it is in the Quran.
 */
export function readAnswer(text, { corpus, ayat, seen, arriving = false }) {
    const shown = new Set();
    let removed = 0;
    const points = text
        // While the answer is still arriving, the last citation can be half written.
        .replace(arriving ? /\[[^\]]*\]?$/ : /$^/, '')
        .split(/\n\s*\n|\n(?=\s*(?:[-*•]|\p{Nd}+[.)])\s)/u)
        .map((paragraph) => {
            const refs = [];
            const words = paragraph
                .replace(citation, (_, list) => { refs.push(...readRefs(list)); return ''; })
                .replace(quotedAyah, (quote, inner) => { if (inQuran(inner, ayat)) return quote; removed++; return ''; })
                .replace(/^\s*(?:#{1,6}|[-*•])\s+/gm, '')
                .replace(/\*\*|__|`/g, '')
                // Commas that stood between the removed citations.
                .replace(/(?:\s*[,،;؛])+(?=\s*(?:[.؟?!]|$))/g, '')
                .replace(/\s+([.،,؛])/g, '$1')
                .replace(/\s+/g, ' ')
                .trim();
            const verses = [];
            for (const ref of new Set(refs)) {
                const verse = corpus.verse(ref);
                if (!verse || !seen.has(ref)) { removed++; continue; }
                verses.push({ ...verse, repeated: shown.has(ref) });
                shown.add(ref);
            }
            return { text: words, verses };
        })
        .filter((point) => point.text || point.verses.length);
    return { points, removed };
}
