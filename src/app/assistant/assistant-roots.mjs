/*
 * Lets the search assistant choose «كلمات الجذر» for the words of a request.
 *
 * The planner model was trained before root search existed and refuses requests that mention roots, so it stays
 * unchanged. readRequest() takes the root wording out and remembers which quoted words it was about; the model
 * plans the rest; chooseRoots() then widens those words in the parts that the model proposed.
 * Without any root wording, a word is widened only when the Quran does not have the text as it was typed.
 */
import {
    all_ayat,
    getRegexPatternForString,
    QuranSearchBlocks,
} from '../core/quran-engine.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { fillRelated } from '../core/related-words.mjs';

const PAIRS = { '«': '»', '"': '"', '“': '”' };
const MARKS = /[\u064B-\u065F\u0670ـ]/g;
const START = '(?<=^|[\\s،؛,.:])';
const END = '(?=$|[\\s،؛,.:!؟?])';
const NOUN = '(?:مشتقات|اشتقاقات|تصريفات|تصاريف|صيغ|جذر|جذور)';
const ALL = '(?:(?:كل|جميع|سائر|باقي|مختلف|نفس)\\s+)?';
const WORDS_OF = '(?:(?:(?:ال)?كلمات|(?:ال)?كلمه)\\s+(?:من\\s+|لها\\s+|ذات\\s+)?|(?:المشتقه|مشتقه|الماخوذه)\\s+من\\s+)?';
const pattern = (source) => new RegExp(START + source + END, 'gu');

/** «دون مشتقاتها»، «حرفيًا»: search for exactly what was typed. */
const LITERAL = pattern(
    '(?:(?:و?(?:بدون|دون|بلا)|و?من\\s+غير|و?لا\\s+(?:تستخدم|تشمل|تبحث\\s+عن|تبحث|اريد|تضف))\\s+' + ALL +
    '(?:ب?(?:ال)?' + NOUN + '|لل?جذر)(?:ها|ه|هما|هم)?(?:\\s+الكلم(?:ه|ات))?|حرفيا|بالنص\\s+الحرفي)',
);
/** «بحسب الجذر»، «مع المشتقات»: every quoted word. */
const EVERY = pattern(
    '(?:(?:باستخدام|بحسب|حسب|وفق|علي\\s+اساس)\\s+(?:ال)?' + NOUN + '|و?بال' + NOUN + '|بجذور|و?مع\\s+' + ALL + 'ال' + NOUN +
    '|و' + ALL + 'المشتقات)(?:\\s+الكلمات)?',
);
/** «ومشتقاتها»، «بكل صيغها»، «من نفس الجذر»: the quoted word before it («هما»: the two before it). */
const AFTER = pattern(
    '(?:(?:و?مع|و?من)\\s+|وب|و|ب)?' + ALL + WORDS_OF + ALL + '(?:ال)?' + NOUN + '(?:(ها|هما|هم|ه)|(?<=نفس\\s+الجذر))',
);
const DERIVED = pattern('(?:و?مع\\s+|و)?(?:كل\\s+)?ما\\s+(?:اشتق|يشتق|اشتقت)\\s+من(ها|هما|ه)');
/** «كلمات من جذر»، «مشتقات كلمة» right before a quoted word. */
const BEFORE = new RegExp(
    START + '(و)?' + ALL + WORDS_OF + ALL + '(?:من\\s+|لل|ل|ب)?(?:ال)?(?:' + NOUN + '|(جذري|جذرين))' +
    '(?:\\s+(?:ال)?(?:كلمه|كلمتين|كلمتي|كلمات|فعل|لفظ|اسم))?\\s*:?\\s*$', 'u',
);
/** «أحد الجذرين «علم» أو «عمل»»: every quoted word from here on. */
const ONE_OF = new RegExp(START + '(?:احد|اي\\s+من)\\s+(?:ال)?(?:جذرين|جذور)\\s*:?\\s*$', 'u');
const ROOT_LEFT = pattern('(?:و|ب|وب|لل)?(?:ال)?' + NOUN + '(?:ها|ه|هما|هم)?');

/** Words around one quoted text that only say «find it»; the model is not needed for these. */
const PLAIN = new Set((
    'ابحث بحث اريد اعرض اظهر هات اعطني اوجد جد فتش دلني عن علي في لي كل جميع الايات ايات ايه الايه القران الكريم ' +
    'التي اللتي فيها بها وردت ورد ذكرت ذكر تذكر تحتوي تحوي تضم تشمل كلمه الكلمه كلمات الكلمات لفظ نص مواضع موضع من'
).split(' '));

/** Written before or after root wording, but never the word meant by it. */
const NOT_A_WORD = new Set((
    'كلمة الكلمة كلمات الكلمات كلمه الكلمه عبارة العبارة لفظ فعل الفعل عن من في على ثم أو و مع هذه هذا هذين كل جميع نفس ' +
    'ابحث أريد اريد اعرض بعد قبل واستبعد استبعد التي الآيات الايات بها فيها باستخدام بحسب حسب وفق أساس اساس دون بدون بلا غير ' +
    'لا تستخدم تشمل أحد احد إحدى احدى'
).split(' '));

const LETTERS = '[\\u0621-\\u063A\\u0641-\\u0652\\u0670]';

/** Same letter folding as the model's own reading of the request. */
function fold(text) {
    return text
        .normalize('NFKC')
        .replace(MARKS, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه');
}

/** Split into the text around the quotes (one more than the quotes); null when the quotes do not pair up. */
function splitQuotes(request) {
    const around = [''];
    const quotes = [];
    for (let i = 0; i < request.length; i++) {
        const closing = PAIRS[request[i]];
        if (!closing) {
            around[around.length - 1] += request[i];
            continue;
        }
        const end = request.indexOf(closing, i + 1);
        if (end < 0) return null;
        quotes.push(request.slice(i + 1, end));
        around.push('');
        i = end;
    }
    return { around, quotes };
}

/** «جذر ر ح م» and «الصبر ومشتقاته» name the word clearly enough to do without quotation marks. */
function addQuotes(text) {
    const quoted = (whole, before, word) =>
        NOT_A_WORD.has(word) || new RegExp('^(?:ال)?' + NOUN + '$', 'u').test(fold(word)) ? whole : before + '«' + word + '»';
    return text
        .replace(
            new RegExp('((?:^|\\s)(?:من\\s+|عن\\s+)?(?:ال|ب|بال|لل)?جذر\\s+)(' + LETTERS + '(?:[\\s-]+' + LETTERS + '){2,3})(?=$|[\\s،,.؟?])', 'u'),
            '$1«$2»',
        )
        .replace(
            new RegExp('((?:^|\\s)(?:ال|ب|بال|لل)?' + NOUN + '\\s+(?:(?:ال)?(?:كلمة|كلمه|فعل|لفظ)\\s+)?)(' + LETTERS + '{2,})(?=$|[\\s،,.؟?])', 'u'),
            quoted,
        )
        .replace(
            new RegExp('(^|\\s)(' + LETTERS + '{2,})(?=\\s+(?:و|مع\\s+|ب)(?:(?:كل|جميع)\\s+)?' + NOUN + '(?:ها|ه|هم|هما)(?:$|[\\s،,.؟?]))', 'u'),
            quoted,
        );
}

/** «ر ح م» and «ر-ح-م» name the root «رحم». */
export function joinRootLetters(text) {
    const letters = text.trim().split(/[\s\-ـ،,]+/).filter(Boolean);
    return letters.length > 2 && letters.every((letter) => QuranRoots.normalizeWord(letter).length === 1)
        ? letters.join('')
        : text;
}

/**
 * What the request says about roots, and the request without it for the model.
 * roots: per quoted text, whether its root was asked for. literal: roots were ruled out.
 */
export function readRequest(request) {
    const plain = { text: request, quotes: [], roots: [], literal: false, simple: false, unclear: false };
    let split = splitQuotes(request);
    if (!split) return plain;
    if (!split.quotes.length) split = splitQuotes(addQuotes(request));
    const { quotes } = split;
    Object.assign(plain, { quotes, roots: quotes.map(() => false) });
    const around = split.around.map(fold);
    const roots = quotes.map(() => false);
    let literal = false;

    const mark = (from, to) => {
        for (let i = Math.max(0, from); i < Math.min(quotes.length, to); i++) roots[i] = true;
    };
    for (let i = 0; i < around.length; i++) {
        const previous = (pronoun) => {
            if (i === 0) mark(0, 1);
            else mark(pronoun === 'هما' ? i - 2 : i - 1, i);
            return ' ';
        };
        around[i] = around[i]
            .replace(LITERAL, () => {
                literal = true;
                return ' ';
            })
            .replace(EVERY, () => {
                mark(0, quotes.length);
                return ' ';
            })
            .replace(DERIVED, (_, pronoun) => previous(pronoun))
            .replace(AFTER, (_, pronoun) => previous(pronoun));
        if (i === quotes.length) continue;
        around[i] = around[i]
            .replace(ONE_OF, () => {
                mark(i, quotes.length);
                return quotes.length - i > 2 ? 'احد هذه الخيارات ' : 'احد الخيارين ';
            })
            .replace(BEFORE, (whole, and, both) => {
                const several = both || /جذور/.test(whole);
                mark(i, several ? quotes.length : i + 1);
                return and ? 'و ' : ' ';
            });
    }

    const unclear = around.some((text) => text.search(ROOT_LEFT) >= 0);
    if (!literal && !unclear && !roots.includes(true)) return plain;
    const texts = quotes.map((quote, index) => (roots[index] ? joinRootLetters(quote) : quote));
    const isPlain = (text) =>
        text.replace(/[،؛,:.!؟?]/g, ' ').split(/\s+/).filter(Boolean).every((word) => PLAIN.has(word));
    const simple = texts.length === 1 && roots[0] && !literal && isPlain(around.join(' '));
    // The wording that the model knows best, for what may follow it: «في بداية الآية فقط».
    if (!simple && roots[0] && texts.length === 1 && isPlain(around[0])) around[0] = 'ابحث عن نص';
    return {
        text: around.map((text, index) => text + (index < texts.length ? ' «' + texts[index] + '» ' : ''))
            .join('').replace(/\s+/g, ' ').trim(),
        quotes: texts,
        roots: literal ? roots.map(() => false) : roots,
        literal,
        simple,
        unclear,
    };
}

/** The proposal for «كلمات من جذر «رحم»», which needs no model. */
export function simpleProposal(reading) {
    return {
        status: 'suggestion',
        blocks: [Object.assign(QuranSearchBlocks.create('text', reading.quotes[0]), { matchMode: /\s/.test(reading.quotes[0].trim()) ? 'phrase' : 'whole' })],
        reference: { surah: null, ayah: null },
        settings: { searchFromBeginning: false, searchOnEnd: false, removeLastHarakah: false },
    };
}

let wordCounts;
function timesInQuran(letters) {
    if (!wordCounts) {
        wordCounts = new Map();
        for (const ayah of all_ayat)
            for (const word of QuranRoots.siteTokens(ayah.text).map(QuranRoots.normalizeWord))
                wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
    }
    return wordCounts.get(letters) || 0;
}

function isQuranWord(word) {
    return timesInQuran(QuranRoots.normalizeWord(word)) > 0;
}

/** Mostly a word without a root: «إن» is nearly always the particle and rarely «آن». */
function isParticle(word, index) {
    const letters = QuranRoots.normalizeWord(word);
    const withRoot = (index.data.lookup[letters] || []).reduce((sum, [, count]) => sum + count, 0);
    return withRoot < timesInQuran(letters) / 2;
}

/** Single letters, and «الله», whose root is never searched for. */
const hasNoRoot = (letters) => letters.length < 2 || /^(?:[وف])?(?:ال|ل|بال|تال)له$/.test(letters);

/** The root that chooseRoots() uses for one word asked for by itself, without guessing; null when there is none. */
export function knownRoot(word, index) {
    return hasNoRoot(QuranRoots.normalizeWord(word)) ? null : index.candidates(word).candidates[0] ?? null;
}

/** Foreign words get confident guesses too («انترنت»), so the word must also hold the root's strong letters in order. */
function isLikelyRoot(word, candidate) {
    const strong = Array.from(QuranRoots.normalizeWord(candidate.root).replace(/[اويء]/g, ''));
    return candidate.probability >= 0.9 && new RegExp(strong.join('.*'), 'u').test(QuranRoots.normalizeWord(word));
}

export function occurs(block) {
    const query = QuranSearchBlocks.compile([block]).query;
    const regex = query && getRegexPatternForString(query, { wordMatch: 'contains' });
    if (!regex) return false;
    return all_ayat.some((ayah) => {
        regex.lastIndex = 0;
        return regex.test(ayah.text);
    });
}

/** Text fields in the order in which the model fills them from the quoted texts. */
function fieldsOf(block) {
    if (block.type === 'text' || block.type === 'letter') return ['value'];
    return QuranSearchBlocks.rootWordFields(block);
}

/** Text joined to single letters is part of a word, and so are the first or last letters of words. */
function takesRoots(block, blocks) {
    // Conditions on the whole ayah are not joined to the parts written next to them.
    const placed = blocks.filter((other) => !['exclude', 'allRoots'].includes(other.type));
    const at = placed.indexOf(block);
    const isJoined = (left, right) => left && right && right.join !== 'space' && !QuranSearchBlocks.separates(left, right);
    const isLetter = (other) => ['letter', 'letters'].includes(other?.type);
    if (at >= 0 && isLetter(placed[at - 1]) && isJoined(placed[at - 1], block)) return false;
    if (at >= 0 && isLetter(placed[at + 1]) && isJoined(block, placed[at + 1])) return false;
    if (!QuranSearchBlocks.rootWordFields(block).length) return false;
    return !['starts', 'ends'].includes(block.matchMode) || block.type === 'context' || block.type === 'between';
}

/** Whether the user can switch this proposal to root words. */
export function canChooseRoots(proposal) {
    // Related words are chosen from their group instead.
    return !proposal.blocks.some((block) => block.type === 'related') && proposal.blocks.some((block) => block.type !== 'exclude' && takesRoots(block, proposal.blocks));
}

function relatedChoice(block, groups) {
    return { text: block.value, group: block.group, words: block.lemmas, groups: groups.map((group) => group.name) };
}

/** The proposal with another group for its related part number at (counted among such parts): {proposal, choice}. */
export function chooseGroup(proposal, at, groupName, index) {
    const blocks = structuredClone(proposal.blocks);
    const block = blocks.filter((other) => other.type === 'related')[at];
    const groups = fillRelated(block, index, { groupName });
    return { proposal: { ...proposal, blocks }, choice: relatedChoice(block, groups) };
}

/** The same request with the root of every searched word asked for; excluded words stay as typed. */
export function askForRoots(reading, proposal) {
    const roots = proposal.blocks.flatMap((block) =>
        fieldsOf(block).map(() => block.type !== 'exclude' && takesRoots(block, proposal.blocks)));
    return { ...reading, roots, literal: false };
}

/**
 * The proposal with root words, or null when nothing changes.
 * chosen: [{text, root, letters, reason: 'asked' | 'absent', guessed}]; missing: words with no known root.
 * repeated: two words of one root in «آية تجمع جذور كلمتين أو أكثر», which needs different roots; or null.
 * related: [{text, group, words, groups}] for each «كلمات متقاربة المعنى» part; unrelated: a word without related words, or null.
 * absentForm: a word asked for by «بصيغة» that the root does not have; or null.
 * tools: {index, model()}, from QuranRoots; the model is only loaded for words outside the Quran.
 */
export async function chooseRoots(proposal, reading, tools) {
    const blocks = structuredClone(proposal.blocks);
    const chosen = [];
    const missing = [];
    let unsupported = false;
    let repeated = null;
    let absentForm = null;
    const related = [];
    let unrelated = null;
    if (reading.literal && !blocks.some((block) => block.type === 'related')) return null;

    async function rootOf(word, wholeText) {
        const letters = QuranRoots.normalizeWord(word);
        if (hasNoRoot(letters)) return null;
        let { candidates, needsModel } = tools.index.candidates(word);
        // In a phrase, particles such as «من» and «ثم» stay as typed although they spell a root.
        if (!wholeText && isParticle(word, tools.index)) return null;
        if (!candidates.length && needsModel) candidates = tools.index.candidates(word, await tools.model()).candidates;
        return candidates[0] ?? null;
    }

    const queryOf = (candidate, lemmas = []) =>
        QuranRoots.formsQuery(tools.index.details(candidate.rootId).lemmas
            .filter((group) => !lemmas.length || lemmas.includes(group.lemma)).flatMap((group) => group.forms));

    /** The words of the root that were asked for, in the spelling of the index. */
    function lemmasOf(candidate, asked = []) {
        const names = tools.index.details(candidate.rootId).lemmas.map((group) => group.lemma);
        return [...new Set(asked.map((typed) => {
            const word = typed.trim();
            const found = names.find((name) => name === word) ??
                names.find((name) => QuranRoots.normalizeWord(name) === QuranRoots.normalizeWord(word));
            if (!found) absentForm ??= word;
            return found;
        }).filter(Boolean))];
    }

    function widen(block, field, index, word, candidate, wholeText) {
        if (block.type === 'text' && wholeText) {
            const { join } = block;
            const lemmas = lemmasOf(candidate, block.lemmas);
            for (const key of Object.keys(block)) delete block[key];
            Object.assign(block, QuranSearchBlocks.create('root', word), { root: candidate.root, lemmas, query: queryOf(candidate, lemmas) });
            if (join !== undefined) block.join = join;
            return;
        }
        block.rootWords = [
            ...(block.rootWords || []),
            { field, word: index, text: word, root: candidate.root, query: queryOf(candidate) },
        ];
    }

    const note = (word, candidate, reason) => chosen.push({
        text: word,
        root: candidate.root,
        letters: Array.from(candidate.root).join(' '),
        reason,
        guessed: candidate.source === 'model',
    });

    let quote = 0;
    for (const block of blocks) {
        if (block.type === 'related') {
            quote++;
            const groups = fillRelated(block, tools.index);
            if (groups.length) related.push(relatedChoice(block, groups));
            else unrelated ??= block.value;
            continue;
        }
        if (block.type === 'allRoots') {
            quote += block.roots.length;
            for (const [at, entry] of block.roots.entries()) {
                const candidate = await rootOf(entry.value, true);
                if (!candidate) {
                    missing.push(entry.value);
                    continue;
                }
                const same = block.roots.slice(0, at).find((other) => other.root === candidate.root);
                if (same) repeated ??= [same.value, entry.value];
                Object.assign(entry, { root: candidate.root, query: queryOf(candidate) });
                note(entry.value, candidate, 'asked');
            }
            continue;
        }
        for (const field of fieldsOf(block)) {
            const text = QuranSearchBlocks.fieldText(block, field) || (field === 'value' ? String(block.value ?? '') : '');
            const asked = reading.quotes[quote] === text && reading.roots[quote] === true;
            quote++;
            const words = QuranSearchBlocks.fieldWords(text);
            if (!words.length) continue;
            if (!takesRoots(block, blocks)) {
                unsupported ||= asked;
                continue;
            }
            const whole = words.length === 1;
            if (asked) {
                let found = false;
                for (const [index, word] of words.entries()) {
                    const candidate = await rootOf(word, whole);
                    if (!candidate) continue;
                    widen(block, field, index, word, candidate, whole);
                    note(word, candidate, 'asked');
                    found = true;
                }
                if (!found) missing.push(text);
                continue;
            }
            // Excluding a word that never occurs changes nothing; excluding its whole root would.
            if (block.type === 'exclude') continue;
            const alone = Object.assign(QuranSearchBlocks.create('text', text), {
                matchMode: ['text', 'alternatives'].includes(block.type) ? block.matchMode : 'contains',
            });
            if (/[^\s\u0621-\u0652\u0670\u0671]/u.test(text) || occurs(alone)) continue;
            const options = [];
            for (const [index, word] of words.entries()) {
                const candidate = await rootOf(word, whole);
                if (candidate && (candidate.source !== 'model' || isLikelyRoot(word, candidate)))
                    options.push({ index, word, candidate, known: isQuranWord(word) });
            }
            // Widen as little as possible: the words the Quran does not have, then one word, then all of them.
            const absent = options.filter((option) => !option.known);
            const tries = [absent, ...options.map((option) => [option]), options].filter((list) => list.length);
            const list = tries.find((attempt) => {
                const trial = structuredClone(alone);
                attempt.forEach((option) => widen(trial, 'value', option.index, option.word, option.candidate, whole));
                return occurs(trial);
            });
            list?.forEach((option) => {
                widen(block, field, option.index, option.word, option.candidate, whole);
                note(option.word, option.candidate, 'absent');
            });
        }
    }
    if (!chosen.length && !missing.length && !unsupported && !related.length && !unrelated) return null;
    return { proposal: { ...proposal, blocks }, chosen, missing, unsupported, repeated, absentForm, related, unrelated };
}
