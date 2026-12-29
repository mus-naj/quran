/*
 * Results of searches made of several parts, checked against a second count of the same Quran text
 * (support/reference-search.mjs) that shares no code with the search engine.
 * The searches are made from real ayat with fixed seeds, so a failure repeats and names the search that differs.
 */
import { all_ayat, getRegexPatternForString, QuranSearchBlocks } from '../src/app/core/quran-engine.mjs';
import { createSearchState } from '../src/app/search/search-state.mjs';
import { referenceSearch, tokens } from './support/reference-search.mjs';
import { OPTIONS, random, searchFor } from './support/search-cases.mjs';
import { lists, rootEntry, rootsOf, words } from './support/word-lists.mjs';

const part = (type, value, options) => ({ ...QuranSearchBlocks.create(type, value), ...options });
const whole = (value) => part('text', value, { matchMode: 'whole' });
const names = Object.keys(OPTIONS);
const indexOf = new Map(all_ayat.map((ayah, index) => [ayah.sura_id + ':' + ayah.verse_id, index]));
/** The ayat around one, to check many searches in little time. */
const around = (place, size) => all_ayat.slice(Math.max(0, indexOf.get(place) - size / 2), indexOf.get(place) + size / 2);
const describeSearch = (blocks, settings) => blocks.map((block) => QuranSearchBlocks.preview(block)).join(' ، ') + ' ' + JSON.stringify(settings);

function open(ayat, params = {}) {
    const vm = createSearchState({
        ayat,
        location: { read: () => params, write: (next) => (params = next), baseUrl: () => 'https://example.test/' },
        window: { setTimeout() {}, localStorage: { getItem: () => null, setItem() {} } },
    });
    return { vm, link: () => params };
}

/** Search as the page does, with the parts and settings of its editor. */
function search(blocks, { ayat = all_ayat, fromBeginning = false, onEnd = false, wordMatch = 'contains', surah = null, ayah = null } = {}) {
    const page = open(ayat);
    page.vm.queryBlocks = QuranSearchBlocks.normalise(structuredClone(blocks));
    page.vm.reference = { surah, ayah };
    page.vm.searchConfig = { searchFromBeginning: fromBeginning, searchOnEnd: onEnd, excludePartOfWords: wordMatch === 'whole', wordMatch };
    page.vm.searchButtonClicked();
    expect(page.vm.builderError).toBe('');
    page.vm.destroy();
    return page;
}

const places = (vm) => vm.foundAyat.map((group) => group.sura_id + ':' + group.verse_id);

/** Every ayah, every count and every collected word must be the same in both. Returns the expected results. */
function check(blocks, settings = {}) {
    const { ayat = all_ayat, ...shown } = settings;
    const name = describeSearch(blocks, shown);
    const { vm, link } = search(blocks, settings);
    const expected = referenceSearch(blocks, ayat, { ...settings, words });
    const found = new Map(vm.foundAyat.map((group) => [group.sura_id + ':' + group.verse_id, group]));
    // Where a part can be read in several ways, a word exclusion judges the reading that the page shows.
    const oneReading = !blocks.some((block) => block.type === 'exclude' && block.scope === 'word');
    expect(places(vm).filter((place) => !expected.some((item) => item.place === place))).withContext('زائد: ' + name).toEqual([]);
    expect(expected.filter((item) => (oneReading || item.certain) && !found.has(item.place)).map((item) => item.place))
        .withContext('ناقص: ' + name).toEqual([]);
    for (const { place, length, certain, count, values, possible } of expected) {
        const group = found.get(place);
        if (!group) continue;
        const context = place + ' ' + name;
        if (group.ayat.length !== length) expect(group.ayat.length).withContext(context).toBe(length);
        if (certain && group.occurrenceCount !== count) expect(group.occurrenceCount).withContext('العدد: ' + context).toBe(count);
        if (!vm.resultsHaveCaptures || blocks.some((block) => ['sameAyah', 'ayahBreak'].includes(block.type))) continue;
        const collected = group.exact_match.map((value) => value.trim());
        if (certain) {
            if (collected.join('|') !== values.join('|')) expect(collected).withContext('الكلمات: ' + context).toEqual(values);
        } else for (const value of collected) if (!possible.has(value)) fail('كلمات ليست في موضعها: ' + value + ' ' + context);
    }
    return { expected, link, places: places(vm) };
}

describe('The second count itself', function () {
    const ayat = [' قَالَ رَبِّ ۖ إِنِّي قَالَ ', ' رَبِّ الْعَالَمِينَ ۩ ', ' قُلْ هُوَ '].map((text, index) => ({ sura_id: 1, verse_id: index + 1, text }));
    const found = (blocks, settings) => referenceSearch(blocks, ayat, settings).map(({ place, count, values }) => [place, count, ...values]);

    it('reads words, letters, signs and collected words from the text', function () {
        expect(tokens(ayat[0].text).map((token) => token.sign ?? token.units.length)).toEqual([3, 2, 'ۖ', 3, 3]);
        expect(found([whole('قال')])).toEqual([['1:1', 2, 'قَالَ', 'قَالَ']]);
        expect(found([whole('قال'), whole('إني')])).toEqual([]);
        expect(found([whole('رب'), part('capture', '', { count: 2 })])).toEqual([['1:1', 1, 'إِنِّي قَالَ']]);
        expect(found([part('text', 'ق'), part('letters', '', { repetition: 'exact', count: 1 }), part('letter', '', { letterMode: 'specific', value: 'ل' })]))
            .toEqual([['1:1', 2, 'قَالَ', 'قَالَ']]);
        expect(found([part('symbol', '', { symbol: 'ۖ', symbolMode: 'after', count: 1 })])).toEqual([['1:1', 1, 'إِنِّي']]);
    });

    it('follows breaks, conditions and settings', function () {
        const next = (ayahMode) => part('ayahBreak', '', { ayahMode });
        expect(found([whole('قال'), next('edge'), whole('رب')]).length).toBe(1);
        expect(found([whole('إني'), next('edge'), whole('رب')])).toEqual([]);
        expect(found([whole('إني'), next('anywhere'), whole('العالمين')]).length).toBe(1);
        expect(found([part('text', 'العالمين'), next('edge'), whole('قل')]).length).toBe(1);
        expect(found([whole('إني'), part('sameAyah'), whole('رب')]).length).toBe(1);
        expect(found([whole('رب'), part('exclude', '', { choices: [{ value: 'العالمين' }] })]).map(([place]) => place)).toEqual(['1:1']);
        expect(found([whole('رب')], { fromBeginning: true }).map(([place]) => place)).toEqual(['1:2']);
        expect(found([whole('العالمين')], { onEnd: true }).length).toBe(1);
    });
});

describe('Two parts: every option before every other option', function () {
    // Only 36:52 has two signs without a word between them; it has its own spec.
    const twoSigns = (first, second) => /^علامة، (نفسها|كلمات قبلها)/.test(first) && /^علامة، (نفسها|كلمات بعدها)/.test(second);

    it('finds two signs in a row in the only ayah that has them', function () {
        const symbols = QuranSearchBlocks.symbols.map((symbol) => symbol.value);
        for (const first of symbols) for (const second of symbols)
            expect(check([part('symbol', '', { symbol: first }), part('symbol', '', { symbol: second })], { ayat: around('36:52', 400) }).places)
                .toEqual(first + second === 'ۜۗ' ? ['36:52'] : []);
    });

    names.forEach((first, row) => {
        it(first, function () {
            names.forEach((second, column) => {
                if (twoSigns(first, second)) return;
                const made = searchFor([first, second], all_ayat, random(1000 * row + column), lists);
                expect(made).withContext(first + ' ثم ' + second).not.toBeNull();
                if (!made) return;
                const { places: found } = check(made.blocks, { ayat: around(made.place, 240) });
                // The ayah that the search was taken from is always one of its results.
                expect(found).withContext(describeSearch(made.blocks)).toContain(made.place);
            });
        });
    });
});

describe('Three parts or more', function () {
    /** Made searches of the given kind; each keeps the ayah it was taken from. */
    function many(count, seed, make) {
        for (let number = 0; number < count; number++) {
            const made = make(random(seed + number), number);
            expect(made).withContext('seed ' + (seed + number)).not.toBeNull();
            if (!made) continue;
            const result = check(made.blocks, made.settings);
            expect(result.places).withContext(describeSearch(made.blocks, seed + number)).toContain(made.place);
            made.also?.(result);
        }
    }
    const some = (dice, count) => Array.from({ length: count }, () => dice.pick(names));
    /** Options that rarely fit together are drawn again. */
    function draw(dice, count, ayat, limits) {
        for (let attempt = 0; attempt < 200; attempt++) {
            const made = searchFor(some(dice, count), ayat, dice, lists, { tries: 200, ...limits });
            if (made) return made;
        }
        return null;
    }

    it('in the whole Quran, and again from the saved link', function () {
        many(24, 20000, (dice, number) => ({
            ...draw(dice, 3 + (number % 3), all_ayat),
            also({ link, places: found }) {
                const again = open(all_ayat, link()).vm;
                again.restoreLocation(link(), true);
                expect(places(again)).toEqual(found);
                again.destroy();
            },
        }));
    });

    it('from the start of the ayah, to its end, or both', function () {
        many(30, 30000, (dice, number) => {
            const fromBeginning = number % 3 !== 1, onEnd = number % 3 !== 0;
            const short = all_ayat.filter((ayah) => tokens(ayah.text).length < 7);
            const made = draw(dice, 3, fromBeginning && onEnd ? short : all_ayat, { atStart: fromBeginning, atEnd: onEnd });
            return made && { ...made, settings: { fromBeginning, onEnd, ayat: around(made.place, 600) } };
        });
    });

    it('with whole words for the whole search, and inside one surah or one ayah number', function () {
        many(30, 40000, (dice, number) => {
            const made = draw(dice, 3, all_ayat, { atStart: true, atEnd: false });
            if (!made) return null;
            const [surah, ayah] = made.place.split(':').map(Number);
            return { ...made, settings: [{ wordMatch: 'starts', ayat: around(made.place, 600) }, { surah }, { ayah }][number % 3] };
        });
    });

    it('in the last ayah of a surah, and in two ayat that end with it', function () {
        const last = all_ayat.filter((ayah, at) => all_ayat[at + 1]?.sura_id !== ayah.sura_id);
        expect(last.length).toBe(114);
        many(12, 45000, (dice, number) => {
            const made = draw(dice, 2, last, {});
            return made && { ...made, settings: { ayah: 'last', ...(number % 3 === 2 && { surah: Number(made.place.split(':')[0]) }) } };
        });
        const every = check([part('word')], { ayah: 'last' });
        expect(every.places ?? every.map((item) => item.place)).toEqual(last.map((ayah) => ayah.sura_id + ':' + ayah.verse_id));
        check([part('text', 'الله'), part('ayahBreak', '', { ayahMode: 'anywhere' }), part('text', 'الله')], { ayah: 'last' });
    });

    const neighbours = (dice) => {
        const at = dice.pick([...all_ayat.keys()].filter((index) => all_ayat[index + 1]?.sura_id === all_ayat[index].sura_id));
        return [all_ayat[at], all_ayat[at + 1]];
    };

    it('across the end of an ayah', function () {
        many(30, 50000, (dice) => {
            for (let attempt = 0; attempt < 200; attempt++) {
                const [first, second] = neighbours(dice);
                // Words after a sign that ends its ayah are another question.
                const left = draw(dice, 1 + dice.below(2), [first], { atEnd: true, tries: 30 });
                const right = left && draw(dice, 1 + dice.below(2), [second], { atStart: true, tries: 30 });
                if (right) return { place: left.place, blocks: [...left.blocks, part('ayahBreak'), ...right.blocks], settings: { ayat: around(left.place, 600) } };
            }
            return null;
        });
    });

    it('anywhere in two successive ayat, and in any order in one ayah', function () {
        many(30, 60000, (dice, number) => {
            const [first, second] = neighbours(dice);
            const sides = [first, ...(number % 3 ? [first] : []), ...(number % 3 !== 1 ? [second] : [])]
                .map((ayah) => [ayah, draw(dice, 1 + dice.below(2), [ayah], { tries: 30 })]);
            if (sides.some(([, made]) => !made)) return null;
            const blocks = sides.flatMap(([ayah, made], index) => !index ? made.blocks
                : [ayah === sides[index - 1][0] ? part('sameAyah') : part('ayahBreak', '', { ayahMode: 'anywhere' }), ...made.blocks]);
            return { place: sides[0][1].place, blocks, settings: { ayat: around(sides[0][1].place, 600) } };
        });
    });

    it('with excluded ayat, wherever the condition stands', function () {
        let removed = 0;
        many(30, 70000, (dice) => {
            const made = draw(dice, 2, all_ayat);
            const ayat = around(made.place, 600);
            const own = new Set(tokens(all_ayat[indexOf.get(made.place)].text).map((token) => token.text));
            const without = referenceSearch(made.blocks, ayat, { words });
            const others = without.length > 1 ? without : ayat.map((ayah) => ({ place: ayah.sura_id + ':' + ayah.verse_id }));
            let other;
            do other = dice.pick(tokens(all_ayat[indexOf.get(dice.pick(others).place)].text)); while (!other.units || own.has(other.text));
            const bare = other.text.replace(/[\u064B-\u0652]/g, '');
            const rule = part('exclude', '', { scope: 'verse', choices: [{ value: other.text }, ...([...own].some((word) => word.replace(/[\u064B-\u0652]/g, '') === bare) ? [] : [{ value: bare }])] });
            const blocks = made.blocks.toSpliced(dice.below(3), 0, rule);
            return { ...made, blocks, settings: { ayat }, also: ({ expected }) => (removed += without.length - expected.length) };
        });
        expect(removed).toBeGreaterThan(10);
    });

    it('with excluded words among the results', function () {
        let removed = 0;
        for (let seed = 80000; seed < 80030; seed++) {
            const dice = random(seed);
            const made = searchFor([dice.pick(names.filter((name) => /جزء|بداية|جذر|متقاربة/.test(name))), dice.pick(['جمع كلمات', 'كلمة غير محددة', 'كلمات من جذر'])], all_ayat, dice, lists);
            const ayat = around(made.place, 600);
            const without = referenceSearch(made.blocks, ayat, { words });
            const value = dice.pick(dice.pick(without).values[0].split(' ').filter((word) => word.length > 1));
            const blocks = made.blocks.toSpliced(dice.below(3), 0, part('exclude', '', { scope: 'word', choices: [{ value }] }));
            const sum = (results) => results.reduce((total, result) => total + result.count, 0);
            removed += sum(without) - sum(check(blocks, { ayat }).expected);
        }
        expect(removed).toBeGreaterThan(29);
    });

    it('with the roots of other words of the ayah', function () {
        many(30, 90000, (dice) => {
            for (let attempt = 0; attempt < 200; attempt++) {
                const made = draw(dice, 2, all_ayat);
                const roots = [...new Set(rootsOf(made.place))];
                if (roots.length < 3) continue;
                const chosen = [dice.pick(roots), dice.pick(roots), dice.pick(roots)].filter((root, index, all) => all.indexOf(root) === index);
                if (chosen.length < 2) continue;
                return { ...made, blocks: made.blocks.toSpliced(dice.below(3), 0, part('allRoots', '', { roots: chosen.map(rootEntry) })), settings: { ayat: around(made.place, 600) } };
            }
            return null;
        });
    });
});

describe('Several parts with known places', function () {
    const root = (name) => part('root', '', rootEntry(name));
    const nextAyah = part('ayahBreak'), anywhereNext = part('ayahBreak', '', { ayahMode: 'anywhere' }), sameAyah = part('sameAyah');
    const examples = [
        ['four words in a row', [whole('يا'), whole('أيها'), whole('الذين'), whole('كفروا')], ['66:7']],
        ['an unknown word between known ones', [whole('قال'), whole('موسى'), part('word'), whole('إن')], ['2:67']],
        ['two phrases side by side', [part('between', 'غفور', { endValue: 'شكور', gapMode: 'adjacent' })], ['35:30', '35:34', '42:23']],
        ['a root, words, any words, and a word', [root('خلق'), whole('السماوات'), whole('والأرض'), part('words'), whole('أيام')],
            ['7:54', '10:3', '11:7', '25:59', '32:4', '50:38', '57:4']],
        ['one of two names before a word', [part('alternatives', '', { choices: [{ value: 'موسى' }, { value: 'عيسى' }] }), whole('ابن')],
            ['2:87', '2:253', '3:45', '4:157', '4:171', '5:110', '5:112', '5:114', '5:116', '19:34', '61:6', '61:14']],
        ['the start of the next ayah', [whole('والعصر'), nextAyah, whole('إن'), part('word'), whole('لفي')], ['103:1']],
        ['anywhere in the next ayah, with another word there', [whole('الجنة'), anywhereNext, whole('النار'), sameAyah, whole('أصحاب')],
            ['7:43', '7:46', '7:49', '10:26']],
        ['a sign and the word after it', [whole('الله'), part('symbol', '', { symbol: 'ۘ' }), part('capture', '', { count: 1 })], ['4:118', '6:124']],
        ['words around a sign', [whole('ملك'), whole('السماوات'), whole('والأرض'), part('symbol', '', { symbol: 'ۚ' }), part('capture', '', { count: 2 })],
            ['42:49', '45:27', '48:14', '57:5', '85:9']],
    ];
    for (const [name, blocks, expected] of examples) it(name, function () {
        expect(check(blocks).places).toEqual(expected);
    });
});

/* Searches that this comparison once found wrong. */
describe('Corrected searches', function () {
    // It stood for exactly one word there: 44 ayat of 452.
    it('«كلمة أو أكثر» after the end of an ayah takes more than one word', function () {
        const { places: found } = check([part('text', 'ون', { matchMode: 'ends' }), part('ayahBreak'), part('words'), whole('الله')]);
        expect(found.length).toBe(452);
        expect(check([whole('الرحيم'), part('ayahBreak'), part('words'), whole('الدين')]).places).toEqual(['1:3']);
    });

    // The same: 6 ayat of 80.
    it('«كلمة أو أكثر» before the end of an ayah takes more than one word', function () {
        expect(check([whole('الله'), part('words'), part('ayahBreak'), whole('إن')]).places.length).toBe(80);
    });

    // The Quran text has a dagger alif here, which is not typed: there were no results, but 270 without harakat.
    it('words typed with harakat match a letter that also has a dagger alif', function () {
        expect(check([whole('ذَلِكَ'), part('word')]).places.length).toBe(270);
        expect(check([whole('هَذَا'), part('word')]).places.length).toBeGreaterThan(0);
    });

    // Only the first shadda typed before its harakah was put in order, so nothing was found.
    it('a shadda typed before its harakah works on every letter', function () {
        const typed = (value) => value.replace(/([\u064E-\u0650])\u0651/g, '\u0651$1');
        const search = (...values) => check(values.map((value) => part('text', value, { join: 'space' }))).places;
        expect(search('إِنَّ', 'اللَّهَ').length).toBe(252);
        expect(search(typed('إِنَّ'), typed('اللَّهَ')).length).toBe(252);
    });

    // An excluded match hid the match that overlaps it: «يُكَذِّبُونَ بِيَوْمِ» was lost to «الَّذِينَ يُكَذِّبُونَ».
    it('a word exclusion keeps a match that overlaps an excluded one', function () {
        const found = check([part('text', 'ن'), part('exclude', '', { scope: 'word', choices: [{ value: 'الذين' }] }), part('word')]).places;
        expect(found.length).toBe(4212);
        expect(found).toContain('83:11');
    });
});

/* The reference search reads the words as the mushaf spells them, so these places are listed by hand. */
describe('Two words that follow one another', function () {
    const pair = (first, second, mode = 'whole') => [part('text', first, { matchMode: mode }), part('text', second, { matchMode: mode, join: 'space' })];
    const found = (blocks) => search(blocks).vm.foundAyat;
    const placesOf = (blocks) => found(blocks).map((group) => group.sura_id + ':' + group.verse_id);

    it('are found where the mushaf parts the lam from its word', function () {
        for (const [first, second, expected] of [
            ['فما', 'للذين', ['70:36']],
            ['فَمَا', 'لِلَّذِينَ', ['70:36']],
            ['فما', 'لهؤلاء', ['4:78']],
            ['ما', 'لهذا', ['18:49', '25:7']],
            ['مَا', 'لِهَذَا', ['18:49', '25:7']],
        ]) {
            for (const mode of ['whole', 'contains', 'starts', 'ends'])
                if (mode === 'whole' || first.length > 2) expect(placesOf(pair(first, second, mode))).withContext(first + ' ' + second + ' ' + mode).toEqual(expected);
            expect(placesOf([part('text', first + ' ' + second)])).withContext(first + ' ' + second).toContain(expected[0]);
            for (const gapMode of ['any', 'adjacent'])
                expect(placesOf([part('between', first, { endValue: second, gapMode })])).withContext(gapMode).toContain(expected[0]);
        }
        expect(found(pair('فما', 'للذين'))[0].exact_match).toEqual(['فَمَالِ الَّذِينَ']);
        expect(found(pair('فما', 'للذين'))[0].text_with_highlight).toContain("<span class='highlightedText'>فَمَالِ الَّذِينَ</span>");
    });

    it('still need each harakah that was typed', function () {
        expect(placesOf(pair('فَمُا', 'للذين'))).toEqual([]);
        expect(placesOf(pair('فما', 'لُلذين'))).toEqual([]);
    });

    it('are found as before where the lam is not parted', function () {
        expect(placesOf(pair('فما', 'للظالمين'))).toEqual(['35:37']);
        expect(placesOf(pair('فمال', 'الذين'))).toEqual(['70:36']);
        expect(placesOf([whole('فما'), part('word')])).not.toContain('70:36');
    });

    // Every pair of the Quran, typed without harakat, in the first ayah that has it.
    it('are found for every pair of the Quran', function () {
        const seen = new Set();
        const missing = [];
        for (const ayah of all_ayat) {
            const list = tokens(ayah.text).filter((token) => token.units).map((token) => token.text.replace(/[\u064B-\u0652\u0670]/g, ''));
            for (let at = 1; at < list.length; at++) {
                const key = list[at - 1] + ' ' + list[at];
                if (seen.has(key)) continue;
                seen.add(key);
                const { query } = QuranSearchBlocks.compile(pair(list[at - 1], list[at]));
                if (!getRegexPatternForString(query, { wordMatch: 'contains' }).test(ayah.text)) missing.push(ayah.sura_id + ':' + ayah.verse_id + ' ' + key);
            }
        }
        expect(seen.size).toBeGreaterThan(40000);
        expect(missing).toEqual([]);
    });
});
