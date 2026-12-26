/*
 * The site's searches as MCP tools, served inside the page.
 *
 * listTools() and callTool() take and return the same shapes as the Model Context Protocol methods tools/list and
 * tools/call, so the same definitions can later sit behind a hosted MCP server. Here nothing is hosted: the model asks
 * for a tool, the page runs its own search, and only the result text goes back to the model.
 */
import { getRegexPatternForString, QuranSearchLink } from '../../core/quran-engine.mjs';
import { toLatin } from '../../core/numerals.mjs';
import { QuranRetrieval } from '../../core/quran-retrieval.mjs';
import { QuranRoots } from '../../core/quran-roots.mjs';

const defaultLimit = 15;
const maxLimit = 40;
const maxAyat = 30;
const notSearchable = /[^\u0621-\u063a\u0641-\u0652\u0670\u0671 ]/g;
const marks = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;
const page = {
    limit: { type: 'integer', minimum: 1, maximum: maxLimit, description: `Ayat to return, ${defaultLimit} by default.` },
    offset: { type: 'integer', minimum: 0, description: 'Ayat to skip, to read further results.' },
};

export const quranTools = [
    {
        name: 'search_by_meaning',
        title: 'البحث بالمعنى',
        description:
            'Rank ayat by how closely they relate to a topic or question. Uses the words of the ayat, related Quranic vocabulary and a tafsir word index. '
            + 'Write the query in Arabic, a few words on one idea. Use this first for topics, rulings, stories and advice. The ranking can include unrelated ayat, so judge each one.',
        inputSchema: {
            type: 'object',
            properties: { query: { type: 'string', description: 'Arabic topic or question, at most 320 characters.' }, limit: page.limit },
            required: ['query'],
            additionalProperties: false,
        },
    },
    {
        name: 'search_text',
        title: 'البحث باللفظ',
        description:
            'Find every ayah that contains an exact Arabic word or phrase, and count the occurrences. Harakat that you write must match; leave them out to match any. '
            + 'Use this for where or how many times a word occurs. It does not find other words of the same root; use search_root for those.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Arabic word or phrase, at most 120 characters.' },
                match: {
                    type: 'string',
                    enum: ['whole', 'contains', 'starts', 'ends'],
                    description: 'whole: complete words (default). contains: also inside longer words. starts / ends: words that start or end with the text.',
                },
                surah: { type: 'integer', minimum: 1, maximum: 114, description: 'Search in this surah only.' },
                ...page,
            },
            required: ['text'],
            additionalProperties: false,
        },
    },
    {
        name: 'search_root',
        title: 'البحث بالجذر',
        description:
            'Find every Quran word built on an Arabic root, with the count of each word, and the ayat they occur in. Give a root such as "ر ح م" or any word of it.',
        inputSchema: {
            type: 'object',
            properties: { word: { type: 'string', description: 'Arabic root or one Arabic word.' }, ...page },
            required: ['word'],
            additionalProperties: false,
        },
    },
    {
        name: 'get_ayat',
        title: 'قراءة الآيات',
        description:
            `Read consecutive ayat of one surah with full harakat, at most ${maxAyat} at a time. Use it to read an ayah in its context before you explain it.`,
        inputSchema: {
            type: 'object',
            properties: {
                surah: { type: 'integer', minimum: 1, maximum: 114 },
                from: { type: 'integer', minimum: 1, maximum: 286 },
                to: { type: 'integer', minimum: 1, maximum: 286, description: 'Last ayah. Leave out to read one ayah.' },
            },
            required: ['surah', 'from'],
            additionalProperties: false,
        },
    },
];

class ToolInputError extends Error {}

/** The model's arguments are untrusted: accept only what the tool's schema allows. */
function validated(tool, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ToolInputError('The arguments must be an object.');
    const { properties, required } = tool.inputSchema;
    for (const name of required) if (input[name] === undefined || input[name] === null) throw new ToolInputError(`"${name}" is required.`);
    const clean = {};
    for (const [name, value] of Object.entries(input)) {
        const rule = Object.hasOwn(properties, name) ? properties[name] : null;
        if (!rule) throw new ToolInputError(`Unknown argument "${name}".`);
        if (value === null) continue;
        if (rule.type === 'integer' && (!Number.isInteger(value) || value < rule.minimum || value > (rule.maximum ?? Infinity)))
            throw new ToolInputError(`"${name}" must be a whole number from ${rule.minimum}${rule.maximum ? ' to ' + rule.maximum : ''}.`);
        if (rule.type === 'string' && (typeof value !== 'string' || !value.trim())) throw new ToolInputError(`"${name}" must be text.`);
        if (rule.enum && !rule.enum.includes(value)) throw new ToolInputError(`"${name}" must be one of: ${rule.enum.join(', ')}.`);
        clean[name] = value;
    }
    return clean;
}

/**
 * @param corpus the questions page's verse corpus
 * @param loadRoots () => Promise of the root index
 * @param loadTafsir () => Promise of the tafsir word index, or null when it is unavailable
 * @param rankByMeaning (query, signal) => Promise of refs from the in-browser meaning model, or null when it is off
 */
export function createQuranTools({ ayat, suwar, corpus, loadRoots, loadTafsir, rankByMeaning }) {
    /** Every ayah a tool has returned. An answer may only cite these. */
    const seen = new Set();
    let verseIndex;

    const plain = (text) => text.replace(marks, '').replace(/\s+/g, ' ').trim();
    const surahName = (id) => plain(suwar[id - 1].title);

    function lines(refs, vowelled = false) {
        return refs.map((ref) => {
            seen.add(ref);
            const [surah] = ref.split(':');
            const text = corpus.verse(ref).text;
            return `[${ref}] ${surahName(Number(surah))}: ${vowelled ? text : plain(text)}`;
        }).join('\n');
    }

    function paged(refs, { limit = defaultLimit, offset = 0 }) {
        const shown = refs.slice(offset, offset + limit);
        const rest = refs.length - offset - shown.length;
        return (shown.length ? '\n' + lines(shown) : '') + (rest > 0 ? `\n(${rest} more ayat; continue with offset ${offset + shown.length})` : '');
    }

    function countText(text, match, surah) {
        const pattern = getRegexPatternForString(text, { wordMatch: match });
        if (!pattern) throw new ToolInputError('This text cannot be searched.');
        const refs = [];
        let occurrences = 0;
        for (const ayah of ayat) {
            if (surah && ayah.sura_id !== surah) continue;
            const count = [...ayah.text.matchAll(pattern)].filter((found) => found[0].trim()).length;
            if (count) refs.push(ayah.sura_id + ':' + ayah.verse_id);
            occurrences += count;
        }
        return { refs, occurrences };
    }

    const run = {
        async search_by_meaning({ query, limit = defaultLimit }, signal) {
            if (query.length > 320) throw new ToolInputError('The query is too long.');
            if (!/[\u0621-\u064a]/.test(query)) throw new ToolInputError('Write the query in Arabic.');
            verseIndex ??= QuranRetrieval.createVerseIndex(ayat);
            const [tafsir, meaning] = await Promise.all([loadTafsir(), rankByMeaning(query, signal)]);
            const refs = QuranRetrieval.fuse(verseIndex.search(query), meaning ?? [], limit, tafsir?.search(query) ?? []);
            return {
                text: refs.length ? 'Ayat ranked by relevance:\n' + lines(refs) : 'No related ayah was found. Try other Quranic words.',
                summary: query, count: refs.length,
            };
        },

        async search_text({ text, match = 'whole', surah, ...range }) {
            const words = text.replace(notSearchable, ' ').replace(/\s+/g, ' ').trim();
            if (!plain(words) || words.length > 120) throw new ToolInputError('Write an Arabic word or phrase of at most 120 characters.');
            let query = words;
            let found = countText(query, match, surah);
            let note = '';
            if (!found.refs.length) {
                query = words.replace(/[اأإآ]/g, '(?:ا|أ|إ|آ)').replace(/[ىي]/g, '(?:ى|ي)').replace(/[ةه]/g, '(?:ة|ه)');
                found = countText(query, match, surah);
                if (found.refs.length) note = ' The spelling was matched loosely (hamza, final ya and ta marbuta).';
            }
            return {
                text: `"${words}" (${match}${surah ? ', surah ' + surah : ''}): ${found.occurrences} occurrences in ${found.refs.length} ayat.${note}`
                    + (found.refs.length ? '' : ' Check the spelling, try match "contains", or search_root.') + paged(found.refs, range),
                summary: words, count: found.refs.length,
                href: '#!/search?q=' + QuranSearchLink.encode({ s: query, word_match: match, surah }),
            };
        },

        async search_root({ word, ...range }) {
            const index = await loadRoots();
            const { candidates } = index.candidates(word);
            const best = candidates[0];
            if (!best) return { text: 'No Quran root was found for this word. Give the root letters instead.', summary: word, count: 0 };
            const details = index.details(best.rootId);
            const refs = QuranRoots.ayatFor(details.lemmas.flatMap((lemma) => lemma.forms), ayat).map((ayah) => ayah.sura + ':' + ayah.verse);
            const others = candidates.slice(1, 4).map((candidate) => candidate.root);
            return {
                text: `Root ${details.letters}: ${best.occurrences} occurrences in ${refs.length} ayat.`
                    + (others.length ? ` The word may also belong to: ${others.join(', ')}.` : '')
                    + '\nWords: ' + details.lemmas.slice(0, 30).map((lemma) => `${lemma.lemma} (${lemma.count})`).join(', ')
                    + paged(refs, range),
                summary: details.letters, count: refs.length,
                href: '#!/roots?w=' + encodeURIComponent(details.letters),
            };
        },

        async get_ayat({ surah, from, to = from }) {
            const last = suwar[surah - 1]['number of ayat'];
            if (from > last) throw new ToolInputError(`Surah ${surah} has ${last} ayat.`);
            if (to < from) throw new ToolInputError('"to" must not come before "from".');
            const end = Math.min(to, last, from + maxAyat - 1);
            const refs = Array.from({ length: end - from + 1 }, (_, index) => surah + ':' + (from + index));
            return {
                text: `Surah ${surah} ${surahName(surah)} (${plain(suwar[surah - 1].where)}, ${last} ayat)\n` + lines(refs, true)
                    + (end < Math.min(to, last) ? `\n(Continue from ayah ${end + 1}.)` : ''),
                summary: `${surahName(surah)} ${from}${end > from ? '–' + end : ''}`, count: refs.length,
                href: `#!/surah?id=${surah}#ayah-${from}`,
            };
        },
    };

    return {
        seen,
        listTools: async () => ({ tools: quranTools }),
        /** An MCP tools/call result. _meta describes the search for the page's list of steps and is not sent to the model. */
        async callTool({ name, arguments: input }, { signal } = {}) {
            const tool = quranTools.find((item) => item.name === name);
            try {
                if (!tool) throw new ToolInputError(`Unknown tool "${name}".`);
                const { text, ...step } = await run[name](validated(tool, input), signal);
                return { content: [{ type: 'text', text }], isError: false, _meta: { title: tool.title, ...step } };
            } catch (error) {
                if (signal?.aborted) throw error;
                const text = error instanceof ToolInputError ? error.message : 'The search failed. Try another tool.';
                return { content: [{ type: 'text', text }], isError: true, _meta: { title: tool?.title ?? '', summary: '', count: 0, failed: true } };
            }
        },
    };
}

/** "2:255", "2:183-185" or a list of them, in any digits, as refs. */
export function readRefs(text) {
    return [...toLatin(text).matchAll(/(\d{1,3})\s*:\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?/g)].flatMap(([, surah, from, to]) => {
        const start = Number(from);
        const end = Math.min(Math.max(Number(to) || start, start), start + maxAyat - 1);
        return Array.from({ length: end - start + 1 }, (_, index) => Number(surah) + ':' + (start + index));
    });
}
