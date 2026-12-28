/*
 * Searches made of several parts, taken from real ayat: each part describes the words or letters that come next
 * in one ayah, so every search has at least that ayah to find. The same seed always makes the same searches.
 */
import { QuranSearchBlocks } from '../../src/app/core/quran-engine.mjs';
import { rowOf, spaceBetween } from './reference-search.mjs';

/** A small repeatable random source (mulberry32). */
export function random(seed) {
    const next = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    const below = (limit) => Math.floor(next() * limit);
    return { below, chance: (share) => next() < share, pick: (list) => list[below(list.length)] };
}

const part = (type, options) => ({ ...QuranSearchBlocks.create(type), ...options });
const vowels = '\u064B\u064C\u064D\u064E\u064F\u0650\u0652';
const spell = (units, marked) => units.map((unit) => unit.letter + (marked ? unit.marks.join('') : '')).join('');
/** Signs that can end their ayah; the words after them are not described here. */
const CLOSING = '۩ۜ';

/**
 * Each option takes what it describes from the text and returns its part, or null when the text there does not suit it.
 * text.words(n): the next n whole words. text.letters(least, most): the next letters of this word; before a part that
 * starts a new word, they run to the end of the word.
 */
const typed = (mode, most) => (text) => {
    const value = text.letters(1, most);
    return value && part('text', { value, matchMode: mode });
};
const list = (mode) => (text, dice) => {
    const value = mode === 'whole' ? text.words(1 + dice.below(2)) : text.letters(2, 4);
    return value && part('alternatives', { matchMode: mode, choices: dice.chance(0.5) ? [{ value }, { value: 'موسى' }] : [{ value: 'النار' }, { value }] });
};
const unknownLetters = (repetition) => (text, dice) => {
    const value = text.letters(1, repetition === 'one' ? 1 : 5, true);
    const count = value?.length;
    return value && part('letters', { repetition, count, minCount: Math.max(1, count - dice.below(2)), maxCount: count + dice.below(3) });
};
const letter = (options) => (text, dice) => {
    const unit = text.letters(1, 1, true)?.[0];
    const mark = unit?.marks.find((item) => vowels.includes(item)) ?? '';
    if (!unit) return null;
    // A harakah on a letter with a shadda is asked for together with its shadda.
    const marked = dice.chance(0.6), shadda = unit.marks.includes('\u0651') && (marked || dice.chance(0.5));
    return part('letter', { value: unit.letter, mark: marked ? mark : '', shadda, ...options });
};
const distance = (gapMode, order) => (text, dice) => {
    const first = text.words(1);
    const between = gapMode === 'adjacent' || (gapMode === 'any' && dice.chance(0.5)) ? 0 : 1 + dice.below(3);
    const skipped = first && (!between || text.words(between));
    const second = skipped && text.words(1);
    if (!second) return null;
    const [value, endValue] = order === 'either' && dice.chance(0.5) ? [second, first] : [first, second];
    return part('between', { value, endValue, gapMode, order, gapCount: between, gapMin: Math.max(0, between - 1), gapMax: between + 1 });
};
const around = (direction) => (text, dice) => {
    const count = 1 + dice.below(2);
    const [first, second] = direction === 'before' ? [text.words(count), text.words(1)] : [text.words(1), text.words(count)];
    return first && second && part('context', { value: direction === 'before' ? second : first, direction, count });
};
const sign = (symbolMode) => (text, dice) => {
    const count = 1 + dice.below(2);
    if (symbolMode === 'before' && !text.words(count)) return null;
    const symbol = text.sign();
    if (!symbol || (symbolMode === 'after' && !text.words(count))) return null;
    return part('symbol', { symbol, symbolMode, count });
};

const open = (matchMode) => ({ type: 'text', matchMode });
const inWord = { type: 'letter' }, wholeWords = { type: 'word' };
const word = (matchMode, count) => (text) => {
    const value = text.words(count);
    return value && part('text', { value, matchMode });
};

/** name: [how it meets the part next to it, what makes it]. Every type and every choice of the parts editor. */
export const OPTIONS = {
    'كلمة أو عبارة، جزء من كلمة': [open('contains'), typed('contains', 3)],
    'كلمة أو عبارة، كلمة كاملة': [wholeWords, word('whole', 1)],
    'كلمة أو عبارة، بداية كلمة': [open('starts'), typed('starts', 3)],
    'كلمة أو عبارة، نهاية كلمة': [open('ends'), typed('ends', 9)],
    'كلمة أو عبارة، عبارة كاملة': [wholeWords, word('phrase', 2)],
    'أحد هذه الخيارات، كاملة': [wholeWords, list('whole')],
    'أحد هذه الخيارات، جزء': [open('contains'), list('contains')],
    'أحد هذه الخيارات، بداية': [open('starts'), list('starts')],
    'أحد هذه الخيارات، نهاية': [open('ends'), list('ends')],
    'علامة، نفسها': [wholeWords, sign('only')],
    'علامة، كلمات قبلها': [wholeWords, sign('before')],
    'علامة، كلمات بعدها': [wholeWords, sign('after')],
    'حرف محدد': [inWord, letter({ letterMode: 'specific' })],
    'حرف محدد اختياري': [inWord, letter({ letterMode: 'specific', letterOptional: true })],
    'أي حرف': [inWord, letter({ letterMode: 'any', value: '' })],
    'حروف، واحد': [inWord, unknownLetters('one')],
    'حروف، واحد أو أكثر': [inWord, unknownLetters('oneOrMore')],
    'حروف، لا حرف أو أكثر': [inWord, unknownLetters('zeroOrMore')],
    'حروف، عدد محدد': [inWord, unknownLetters('exact')],
    'حروف، بين عددين': [inWord, unknownLetters('range')],
    'كلمة غير محددة': [wholeWords, (text) => text.words(1) && part('word')],
    'كلمة أو أكثر': [wholeWords, (text, dice) => text.words(1 + dice.below(3)) && part('words')],
    'جمع كلمات': [wholeWords, (text, dice) => {
        const count = 1 + dice.below(2);
        return text.words(count) && part('capture', { count });
    }],
    'كلمات قبل عبارة': [wholeWords, around('before')],
    'كلمات بعد عبارة': [wholeWords, around('after')],
    ...Object.fromEntries(['any', 'atLeastOne', 'adjacent', 'exact', 'range'].flatMap((gapMode) =>
        ['ordered', 'either'].map((order) => ['المسافة بين عبارتين، ' + gapMode + '، ' + order, [wholeWords, distance(gapMode, order)]]))),
    'كلمات من جذر': [wholeWords, (text) => text.lists.root(text.word())],
    'كلمات متقاربة المعنى': [wholeWords, (text) => text.lists.related(text.word())],
};

/** Reads one ayah from left to right of the search, that is, from its first word on. */
function reader(all, dice, lists) {
    // Most people type without harakat.
    const marked = dice.chance(0.25);
    let t = 0, k = 0, toEnd = false, closed = false;
    const settle = () => {
        if (all[t]?.units && k === all[t].units.length) { t++; k = 0; }
    };
    const nextWord = () => {
        settle();
        if (k || closed) return null;
        while (all[t]?.sign) t++;
        return all[t] ? all[t++] : null;
    };
    return {
        lists,
        begin(at, offset) { t = at; k = offset; },
        /** Whether no word is left. */
        finished() {
            settle();
            return !k && all.slice(t).every((token) => token.sign);
        },
        /** Whether the next letters must run to the end of their word. */
        stop(atEnd) { toEnd = atEnd; },
        /** Whether a new word starts here, or the parts so far stopped inside a word. */
        ready(joined) {
            settle();
            return joined === (k > 0);
        },
        words(count) {
            const words = Array.from({ length: count }, nextWord);
            return words.every(Boolean) ? words.map((word) => spell(word.units, marked)).join(' ') : null;
        },
        word: nextWord,
        sign() {
            settle();
            if (k || !all[t]?.sign || closed) return null;
            closed = CLOSING.includes(all[t].sign);
            return all[t++].sign;
        },
        letters(least, most, units) {
            if (closed) return null;
            if (!k) while (all[t]?.sign) t++;
            if (!all[t]) return null;
            const rest = all[t].units.slice(k);
            const count = toEnd ? rest.length : least + dice.below(Math.min(most, rest.length - 1) - least + 1);
            if (count < least || count > most || count > rest.length) return null;
            const taken = rest.slice(0, count);
            // A dagger alif has no key of its own, so nobody types it.
            if (taken.some((unit) => unit.letter === '\u0670') || rest[count]?.letter === '\u0670') return null;
            k += count;
            return units ? taken : spell(taken, marked);
        },
    };
}

/**
 * A search with these options in this order, and the ayah it was taken from; null when no try found a fitting ayah.
 * atStart: the first part begins the ayah. atEnd: the last part ends it.
 */
export function searchFor(names, ayat, dice, lists, { atStart = false, atEnd = false, tries = 4000 } = {}) {
    const shapes = names.map((name) => OPTIONS[name][0]);
    for (let attempt = 0; attempt < tries; attempt++) {
        const source = dice.pick(ayat);
        const all = rowOf(source).tokens;
        const text = reader(all, dice, lists);
        const at = atStart ? 0 : dice.below(all.length);
        const inside = !atStart && all[at].units && shapes[0].type !== 'word' && shapes[0].matchMode !== 'starts' && dice.chance(0.6);
        text.begin(at, inside ? dice.below(all[at].units.length) : 0);
        const blocks = [];
        for (const [index, name] of names.entries()) {
                        const join = index ? blocks[index - 1].next : 'attached';
            const joined = index > 0 && !spaceBetween(shapes[index - 1], { ...shapes[index], join });
            if (index && !text.ready(joined)) break;
            const next = dice.chance(0.3) ? 'space' : 'attached';
            text.stop(index + 1 < names.length ? spaceBetween(shapes[index], { ...shapes[index + 1], join: next })
                : atEnd || shapes[index].matchMode === 'ends' || dice.chance(0.5));
            const block = OPTIONS[name][1](text, dice);
            if (!block) break;
            blocks.push({ block: { ...block, join }, next });
        }
        if (blocks.length === names.length && (!atEnd || text.finished()))
            return { blocks: blocks.map(({ block }) => block), place: source.sura_id + ':' + source.verse_id };
    }
    return null;
}
