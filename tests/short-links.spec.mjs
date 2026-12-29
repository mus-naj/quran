import { QuranSearchBlocks, QuranSearchLink } from '../src/app/core/quran-engine.mjs';
import { compressText, expandText } from '../src/app/core/link-codec.mjs';
import { createSearchState } from '../src/app/search/search-state.mjs';

const mercy = {
    s: 'رحمة',
    qb: [{ type: 'text', value: 'رحمة' }],
    remove_harakah: false,
    search_only_from_beginning: false,
    search_only_on_end: false,
    exclude_part_of_words: false,
    request: 'رحمة',
};
const mercyShort = 'v2.IyA9sXdp58D7AeIKAA';
const twoAyat = {
    s: 'العالمين\uE004الرحمن',
    qb: [{ type: 'text', value: 'العالمين' }, { type: 'ayahBreak' }, { type: 'text', value: 'الرحمن' }],
    surah: 1,
    ayah: 2,
};

function settings({ qb, ...rest }) {
    return { ...rest, qb: JSON.stringify(qb) };
}

function expectSameSearch(link, expected) {
    const opened = QuranSearchLink.parameters({ q: link });
    expect(opened).toEqual({ ...expected, qb: JSON.stringify(QuranSearchBlocks.normalise(expected.qb)) });
}

function createLocation(params) {
    return {
        read: () => ({ ...params }),
        write: (next, options) => { params = { ...next }; createLocation.options = options; },
        fragment: () => 'main-container',
        baseUrl: () => 'https://example.test/quran/',
    };
}

const browser = { Blob, localStorage: { getItem: () => null, setItem: () => {} }, setTimeout: () => {}, navigator: {} };

describe('Short links', function () {
    // These links stand for the ones people have shared. If this fails, the format changed and shared links are broken.
    it('opens links written when the format was introduced', function () {
        expectSameSearch(mercyShort, mercy);
        expectSameSearch('v2.IyDdvmRm-5Klq5YRTMEY-ib2LgXqAvoemqqA6QuS0IxqAQ', twoAyat);
        expect(QuranSearchLink.parameters({ q: 'v2.Q6-10KorIwuzWgA' })).toEqual({ tab: 'words', start: 1, end: 286 });
    });

    it('opens the longer links that were shared before', function () {
        const old = 'v1.eyJzIjoi2KfZhNi52KfZhNmF2YrZhu6AhNin2YTYsdit2YXZhiIsInFiIjoiW3tcInR5cGVcIjpcInRleHRcIixcInZhbHVlXCI6XCLYp9mE2LnYp9mE2YXZitmGXCJ9LHtcInR5cGVcIjpcImF5YWhCcmVha1wifSx7XCJ0eXBlXCI6XCJ0ZXh0XCIsXCJ2YWx1ZVwiOlwi2KfZhNix2K3ZhdmGXCJ9XSIsInN1cmFoIjoxLCJheWFoIjoyfQ';
        expectSameSearch(old, twoAyat);
    });

    it('does not expand a small link into text that fills the memory', function () {
        const link = compressText('a'.repeat(5 * 2 ** 20));
        expect(link.length).toBeLessThan(10000);
        expect(() => expandText(link)).toThrowError('Link text is too long');
        expect(QuranSearchLink.parameters({ q: 'v2.' + link })).toEqual({ q: 'v2.' + link });
        const long = 'رحمة '.repeat(20000);
        expect(expandText(compressText(long))).toBe(long);
    });

    it('is a small part of the old length', function () {
        for (const search of [mercy, twoAyat].map(settings)) {
            const short = QuranSearchLink.encode(search);
            expect(short).toMatch(/^v2\.[A-Za-z0-9_-]+$/);
            expect(short.length).toBeLessThan(QuranSearchLink.encodePlain(search).length / 3);
        }
    });

    it('keeps any text', function () {
        const everyUnit = String.fromCharCode(...Array.from({ length: 0x10000 }, (_, unit) => unit));
        expect(expandText(compressText(everyUnit)) === everyUnit).toBeTrue();
        expect(expandText(compressText(''))).toBe('');
    });

    it('keeps the search text when the parts do not make it', function () {
        const changed = { s: 'نور', qb: JSON.stringify(QuranSearchBlocks.normalise(mercy.qb)) };
        expect(QuranSearchLink.parameters({ q: QuranSearchLink.encode(changed) })).toEqual(changed);
        const invalid = { s: 'نور', qb: '[broken' };
        expect(QuranSearchLink.parameters({ q: QuranSearchLink.encode(invalid) })).toEqual(invalid);
    });

    it('ignores a link that was cut or changed', function () {
        for (const q of ['v2.', 'v2.invalid', mercyShort.slice(0, -6), 'v3.' + mercyShort.slice(3)])
            expect(QuranSearchLink.parameters({ q })).toEqual({ q });
    });

    it('turns an older link into a short one when it opens, with the same results', function () {
        const location = createLocation({ q: QuranSearchLink.encodePlain(settings(mercy)) });
        const old = createSearchState({ location, window: browser });
        expect(location.read().q).toBe(mercyShort);
        expect(createLocation.options).toEqual({ replace: true, fragment: 'main-container' });
        const short = createSearchState({ location, window: browser });
        expect(old.foundAyat.length).toBeGreaterThan(0);
        expect(short.foundAyat.map((ayah) => ayah.ID)).toEqual(old.foundAyat.map((ayah) => ayah.ID));
        expect(short.queryBlocks).toEqual(old.queryBlocks);
        old.destroy();
        short.destroy();
    });
});
