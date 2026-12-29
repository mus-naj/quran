/*
 * A second, slower way to find what the search parts describe, for checking the site's results.
 * It walks the words and letters of the ayah itself: no regular expressions, and nothing from the search engine.
 * It reads the parts as the editor saves them, and what each option promises in its label and hint.
 *
 * A place in the text is {t, k}: k letters into token t. A token is a word, a Quran sign or the edge of an ayah.
 * Half a letter (k + 0.5) is the place between a typed harakah and a shadda on the same letter that was not typed.
 */
const MARKS = new Set('\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652');
const SHADDA = '\u0651';
const DAGGER = '\u0670';
const SIGNS = new Set('۩ۜۛۚۙۘۗۖ');
const SPACED = ['context', 'between', 'symbol', 'word', 'words', 'capture', 'root', 'related'];
const CONDITIONS = ['exclude', 'allRoots'];

/** Letters with their marks. A dagger alif is a unit of its own: it can be read as a letter or as a mark. */
export function letters(word) {
    const units = [];
    for (const character of word) {
        if (MARKS.has(character)) units.at(-1).marks.push(character);
        else units.push({ letter: character, marks: [] });
    }
    return units;
}

export function tokens(text) {
    let word = 0;
    return text.split(' ').filter(Boolean).map((value) =>
        SIGNS.has(value) ? { sign: value, text: value } : { units: letters(value), text: value, word: word++ },
    );
}

const EDGE = { edge: true, text: '۝' };
const size = (token) => (token.units ? token.units.length : token.edge ? 0 : 1);
const lettersTyped = new Map();
function typedLetters(word) {
    if (!lettersTyped.has(word)) lettersTyped.set(word, letters(word));
    return lettersTyped.get(word);
}

function unique(places) {
    if (places.length < 2) return places;
    const seen = new Set();
    return places.filter((place) => {
        const key = place.t + ',' + place.k + ',' + place.caps.join();
        return !seen.has(key) && seen.add(key);
    });
}

/** The place, and the one after a dagger alif that is read as a mark of the letter before it. */
function withDagger(list, place) {
    return list[place.t].units?.[place.k]?.letter === DAGGER ? [place, { ...place, k: place.k + 1 }] : [place];
}

/** From the end of a token to the starts that may follow it: signs do not separate words, but can be asked for. */
function gap(list, place) {
    if (place.k !== size(list[place.t])) return [];
    const starts = [];
    for (let t = place.t + 1; t < list.length; t++) {
        starts.push({ ...place, t, k: 0 });
        if (!list[t].sign) break;
    }
    return starts;
}

/** From the end of the last word of an ayah, past its signs, to the first word of the next one. */
function nextAyah(list, place) {
    if (place.k !== size(list[place.t])) return [];
    let t = place.t + 1;
    while (list[t]?.sign) t++;
    return t < list.length - 2 && list[t].edge ? [{ ...place, t: t + 2, k: 0 }] : [];
}

/**
 * Past one letter. marks: the harakat that were asked for. A letter with other harakat is not the one asked for;
 * a shadda that was not asked for can only stand at the very end of what is found.
 */
function oneLetter(list, place, accepts, marks = []) {
    const unit = list[place.t].units?.[place.k];
    if (!unit || !accepts(unit) || !marks.every((mark) => unit.marks.includes(mark))) return [];
    if (marks.length && unit.marks.includes(SHADDA) && !marks.includes(SHADDA)) return [{ ...place, k: place.k + 0.5 }];
    return withDagger(list, { ...place, k: place.k + 1 });
}

const typedLetter = (letter) => (unit) => unit.letter === letter || (letter === 'ا' && unit.letter === DAGGER);

const wholeWord = (list, place, accepts) =>
    list[place.t].units && place.k === 0 && accepts(list[place.t]) ? [{ ...place, k: size(list[place.t]) }] : [];

const from = (places, step) => (places.length > 1 ? unique(places.flatMap(step)) : places.length ? step(places[0]) : places);

/** Typed words, each letter with at least the marks typed on it. */
function typedText(list, place, text, wide = () => null) {
    let places = [place];
    for (const [index, word] of text.trim().split(/\s+/).entries()) {
        if (index) places = from(places, (item) => gap(list, item));
        const accepts = wide(index);
        if (accepts) places = from(places, (item) => wholeWord(list, item, accepts));
        else for (const typed of typedLetters(word)) places = from(places, (item) => oneLetter(list, item, typedLetter(typed.letter), typed.marks));
    }
    return places;
}

/** Typed text by «جزء من كلمة»، «كلمة كاملة»، «بداية»، «نهاية» or «عبارة كاملة». */
function typedIn(list, place, text, mode, wide) {
    if (['whole', 'phrase', 'starts'].includes(mode) && place.k) return [];
    const ends = typedText(list, place, text, wide);
    return ['whole', 'phrase', 'ends'].includes(mode) ? ends.filter((end) => end.k === size(list[end.t])) : ends;
}

/** The place after some words in a row, one entry for each allowed number of them. */
function someWords(list, place, least, most) {
    const results = least ? [] : [place];
    let places = [place];
    for (let count = 1; count <= most && places.length; count++) {
        if (count > 1) places = from(places, (item) => gap(list, item));
        places = from(places, (item) => wholeWord(list, item, () => true));
        if (count >= least) results.push(...places);
    }
    return results;
}

const collected = (start, end) => ({ ...end, caps: [...end.caps, start.t + '-' + end.t] });

function collect(list, place, count) {
    return someWords(list, place, count, count).map((end) => collected(place, end));
}

const distances = {
    any: () => [0, Infinity],
    atLeastOne: () => [1, Infinity],
    adjacent: () => [0, 0],
    exact: (block) => [Number(block.gapCount), Number(block.gapCount)],
    range: (block) => [Number(block.gapMin), Number(block.gapMax)],
};

function twoPhrases(list, place, first, second, [least, most]) {
    const near = from(typedText(list, place, first), (end) => gap(list, end));
    const starts = [
        ...(least ? [] : near),
        ...from(near, (start) => (most ? someWords(list, start, Math.max(1, least), most) : [])).flatMap((end) => gap(list, end)),
    ];
    return from(unique(starts), (start) => typedText(list, start, second));
}

/** Every place where the part can end when it starts at the given one. words: what «root» and «related» stand for. */
function partEnds(block, list, place, words) {
    const any = () => true;
    if (block.type === 'symbol') {
        const sign = (start) => (list[start.t].sign === block.symbol && !start.k ? [{ ...start, k: 1 }] : []);
        if (block.symbolMode === 'only') return sign(place);
        if (block.symbolMode === 'before')
            return collect(list, place, Number(block.count)).flatMap((end) => gap(list, end)).flatMap(sign);
        return sign(place).flatMap((end) => gap(list, end)).flatMap((start) => collect(list, start, Number(block.count)));
    }
    switch (block.type) {
        case 'text': {
            const wide = (index) => {
                const entry = block.rootWords?.find((item) => item.field === 'value' && item.word === index);
                return entry && words(entry);
            };
            return typedIn(list, place, block.value, block.matchMode, wide);
        }
        case 'alternatives':
            return unique(block.choices.flatMap((choice) => typedIn(list, place, choice.value, block.matchMode)));
        case 'letter': {
            const marks = [...block.mark, ...(block.shadda ? [SHADDA] : [])];
            const specific = block.letterMode === 'specific';
            const ends = oneLetter(list, place, specific ? typedLetter(block.value) : any, marks);
            return specific && block.letterOptional ? unique([place, ...ends]) : ends;
        }
        case 'letters': {
            const [least, most] = {
                one: [1, 1], oneOrMore: [1, Infinity], zeroOrMore: [0, Infinity],
                exact: [Number(block.count), Number(block.count)], range: [Number(block.minCount), Number(block.maxCount)],
            }[block.repetition];
            // A chosen number counts written letters only.
            const accepts = ['exact', 'range'].includes(block.repetition) ? (unit) => unit.letter !== DAGGER : any;
            const results = least ? [] : [place];
            let places = [place];
            for (let count = 1; count <= most && places.length; count++) {
                places = from(places, (item) => oneLetter(list, item, accepts));
                if (count >= least) results.push(...places);
            }
            return unique(results);
        }
        case 'word': return wholeWord(list, place, any);
        case 'words': return place.k ? [] : someWords(list, place, 1, Infinity);
        case 'capture': return collect(list, place, Number(block.count));
        case 'context':
            if (block.direction === 'before')
                return collect(list, place, Number(block.count)).flatMap((end) => gap(list, end)).flatMap((start) => typedText(list, start, block.value));
            return typedText(list, place, block.value).flatMap((end) => gap(list, end)).flatMap((start) => collect(list, start, Number(block.count)));
        case 'between': {
            const distance = distances[block.gapMode](block);
            const ends = twoPhrases(list, place, block.value, block.endValue, distance);
            return block.order === 'either' ? unique([...ends, ...twoPhrases(list, place, block.endValue, block.value, distance)]) : ends;
        }
        case 'root':
        case 'related': return wholeWord(list, place, words(block));
        default: throw new Error('No reference for ' + block.type);
    }
}

/** Whether a word must end between the two parts. Letters and open ends of typed text can join into one word. */
export function spaceBetween(left, right) {
    return right.join === 'space' || SPACED.includes(left.type) || SPACED.includes(right.type) ||
        (['text', 'alternatives'].includes(left.type) && ['whole', 'phrase', 'ends'].includes(left.matchMode)) ||
        (['text', 'alternatives'].includes(right.type) && ['whole', 'phrase', 'starts'].includes(right.matchMode));
}

const NONE = [];
/** Everything the parts in order can stand for from one start: {start, end, caps}. */
function sequence(blocks, list, start, words) {
    let places = [{ ...start, caps: NONE }], previous = null, crossed = false;
    for (const block of blocks) {
        if (block.type === 'ayahBreak') {
            places = from(places, (place) => nextAyah(list, place));
            crossed = true;
            continue;
        }
        if (previous && !crossed && spaceBetween(previous, block)) places = from(places, (place) => gap(list, place));
        places = from(places, (place) => partEnds(block, list, place, words));
        previous = block;
        crossed = false;
        if (!places.length) break;
    }
    return places;
}

const before = (a, b) => a.t < b.t || (a.t === b.t && a.k < b.k);
const hasTyped = (list, block) => list.some((token, t) => token.units?.some((_, k) =>
    block.choices.some((choice) => typedIn(list, { t, k, caps: [] }, choice.value, block.matchMode).length)));

/** What the parts of one side find in its ayat. certain: each start has one reading, so the count has one answer. */
function findSide(blocks, ayat, { words, starts, ends, wordMatch, wordRules }) {
    const list = ayat.flatMap((ayah) => [EDGE, ...ayah, EDGE]);
    const lastWord = list.findLastIndex((token) => token.units);
    const result = { found: false, certain: true, count: 0, values: [], possible: new Set() };
    // Without a letter or a sign there is nothing to find.
    const empty = (from, to) => from.t === to.t ? from.k === to.k : from.k === size(list[from.t]) && to.k === 0 &&
        list.slice(from.t + 1, to.t).every((token) => token.edge);
    let free = { t: 0, k: 0 };
    for (const [t, token] of list.entries()) {
        // A part that may be absent can start at the end of a word: what follows it then stands alone.
        for (let k = 0; k <= size(token); k++) {
            if ((starts && (t !== 1 || k)) || (['whole', 'starts'].includes(wordMatch) && k)) continue;
            const places = sequence(blocks, list, { t, k }, words);
            if (!places.length) continue;
            const seen = new Map();
            for (const place of places) {
                if (empty({ t, k }, place)) {
                    result.certain = false;
                    continue;
                }
                const last = place.k === size(list[place.t]);
                if (ends && !(last && place.t >= lastWord)) continue;
                if (['whole', 'ends'].includes(wordMatch) && !last) continue;
                const end = withDagger(list, place).at(-1);
                seen.set(end.t + ',' + end.k + ',' + end.caps.join(), end);
            }
            if (!seen.size) continue;
            const readings = [...seen.values()];
            if (readings.length > 1) result.certain = false;
            const texts = (reading) => (reading.caps.length ? reading.caps : [t + '-' + reading.t])
                .map((span) => span.split('-').map(Number))
                .filter(([first, final]) => !wordRules.some((rule) => hasTyped(list.slice(first, final + 1).filter((item) => !item.edge), rule)))
                .map(([first, final]) => list.slice(first, final + 1).map((item) => item.text).join(' '));
            for (const reading of readings) for (const text of texts(reading)) {
                result.found = true;
                result.possible.add(text);
            }
            // Matches do not overlap: the next one starts where this one ends, or later. An excluded one takes no place.
            if (before({ t, k }, free)) continue;
            const kept = texts(readings[0]);
            if (!kept.length) continue;
            free = readings[0];
            result.count++;
            result.values.push(...kept);
        }
    }
    return result;
}

/**
 * The results for the parts, one for each first ayah.
 * ayat: the corpus rows. words(block): a test for the words that a root part or a related part stands for.
 */
export function referenceSearch(blocks, ayat, settings = {}) {
    const { words = () => { throw new Error('No word lists were given'); }, fromBeginning, onEnd, wordMatch, surah, ayah } = settings;
    const rows = ayat.map(rowOf);
    const conditions = blocks.filter((block) => CONDITIONS.includes(block.type));
    const verseRules = conditions.filter((block) => block.type === 'exclude' && block.scope === 'verse');
    const wordRules = conditions.filter((block) => block.type === 'exclude' && block.scope === 'word');
    const needed = conditions.filter((block) => block.type === 'allRoots').map((block) => block.roots.map((entry) => words(entry)));

    // One side for each run of parts that must follow one another; the others can stand anywhere in their ayah.
    const sides = [{ blocks: [], from: 0, to: 1 }];
    for (const block of blocks.filter((item) => !CONDITIONS.includes(item.type))) {
        const side = sides.at(-1);
        if (block.type === 'sameAyah') sides.push({ blocks: [], from: side.to - 1, to: side.to });
        else if (block.type === 'ayahBreak' && block.ayahMode === 'anywhere') sides.push({ blocks: [], from: side.to, to: side.to + 1 });
        else {
            if (block.type === 'ayahBreak') side.to++;
            side.blocks.push(block);
        }
    }
    const length = sides.at(-1).to;
    const lastAyat = {};
    for (const { sura, verse } of rows) lastAyat[sura] = Math.max(lastAyat[sura] ?? 0, verse);
    const results = [];
    for (const [index, row] of rows.entries()) {
        const group = rows.slice(index, index + length);
        if (group.length < length || group.some((item, offset) => item.sura !== row.sura || item.verse !== row.verse + offset)) continue;
        if ((surah && row.sura !== surah) || (ayah && ayah !== 'last' && row.verse !== ayah)) continue;
        if (ayah === 'last' && lastAyat[row.sura] !== group.at(-1).verse) continue;
        if (group.some((item) => verseRules.some((rule) => hasTyped(item.tokens, rule)))) continue;
        if (!needed.every((tests) => group.some((item) => tests.every((test) => item.tokens.some((token) => token.units && test(token)))))) continue;
        const found = [];
        for (const [number, side] of sides.entries()) {
            const result = findSide(side.blocks, group.slice(side.from, side.to).map((item) => item.tokens), {
                words, wordMatch, wordRules, starts: fromBeginning && !number, ends: onEnd && number === sides.length - 1,
            });
            if (!result.found) break;
            found.push(result);
        }
        if (found.length < sides.length) continue;
        results.push({
            place: row.sura + ':' + row.verse,
            length,
            certain: found.every((result) => result.certain),
            count: sides.length > 1 ? 1 : found[0].count,
            values: found.flatMap((result) => result.values),
            possible: new Set(found.flatMap((result) => [...result.possible])),
        });
    }
    return results;
}

const rowCache = new WeakMap();
/** An ayah of the corpus as tokens; the place of a word is «surah:ayah:word», counting words from 0. */
export function rowOf(row) {
    if (!rowCache.has(row)) {
        const list = tokens(row.text);
        for (const token of list) token.place = row.sura_id + ':' + row.verse_id + ':' + token.word;
        rowCache.set(row, { sura: row.sura_id, verse: row.verse_id, tokens: list });
    }
    return rowCache.get(row);
}
