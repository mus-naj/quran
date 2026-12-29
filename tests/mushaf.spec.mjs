import {
    ayatOfPage, formatAyat, groupByPage, PAGE_COUNT, pageOf, parseAyat, parseMatch, readerLinks,
} from '../src/app/core/mushaf.mjs';
import { all_ayat, all_suwar } from '../src/app/core/quran-engine.mjs';

describe('Pages of the mushaf', function () {
    const ref = (ayah) => ayah.sura_id + ':' + ayah.verse_id;
    const ayah = (text) => {
        const [sura_id, verse_id] = text.split(':').map(Number);
        return { sura_id, verse_id };
    };

    it('puts every ayah on exactly one of the 604 pages, in order', function () {
        expect(PAGE_COUNT).toBe(604);
        const all = Array.from({ length: PAGE_COUNT }, (_, index) => ayatOfPage(index + 1));
        expect(all.every((page) => page.length > 0)).toBeTrue();
        expect(all.flat().map((item) => item.ID)).toEqual(all_ayat.map((item) => item.ID));
        all.forEach((page, index) => page.forEach((item) =>
            expect(pageOf(item.sura_id, item.verse_id)).withContext(ref(item)).toBe(index + 1)));
        expect(groupByPage(all_ayat).length).toBe(604);
    });

    it('agrees with the first page of every surah in the corpus', function () {
        all_suwar.forEach((surah) => expect(pageOf(surah.order, 1)).withContext(surah.title).toBe(surah.page));
    });

    it('knows well-known pages', function () {
        expect(pageOf(2, 255)).toBe(42);
        expect(ayatOfPage(1).map(ref)).toEqual(['1:1', '1:2', '1:3', '1:4', '1:5', '1:6', '1:7']);
        expect(new Set(ayatOfPage(604).map((item) => item.sura_id))).toEqual(new Set([112, 113, 114]));
        expect(pageOf(5, 77)).toBe(120);
    });

    it('reads the ayat of a link in any digits and drops what is not an ayah', function () {
        expect([...parseAyat('255,285-286', 2)]).toEqual(['2:255', '2:285', '2:286']);
        expect([...parseAyat('٢:٢٥٥، 3:1')]).toEqual(['2:255', '3:1']);
        expect([...parseAyat('5-999,8,x,0,115:1', 1)]).toEqual(['1:5', '1:6', '1:7']);
        expect([...parseAyat('255')]).toEqual([]);
        expect([...parseAyat(undefined, 2)]).toEqual([]);
    });

    it('writes ayat that read back the same', function () {
        const found = ['2:286', '2:285', '2:255', '2:255', '3:1'].map(ayah);
        expect(formatAyat(found.slice(0, 4), 2)).toBe('255,285-286');
        expect(formatAyat(found)).toBe('2:255,2:285-286,3:1');
        expect([...parseAyat(formatAyat(found))]).toEqual(['2:255', '2:285', '2:286', '3:1']);
    });

    it('links a found ayah to its surah and page with the others found there', function () {
        const links = readerLinks(['2:255', '2:256', '2:286', '3:2'].map(ayah));
        expect(links.surah(ayah('2:255'))).toBe('#!/surah?id=2&ayat=255-256,286#ayah-255');
        expect(links.page(ayah('2:255'))).toBe('#!/surah?page=42&ayat=2:255-256');
        expect(links.surah(ayah('3:2'))).toBe('#!/surah?id=3&ayat=2#ayah-2');
    });

    it('carries the matched parts of the found ayat', function () {
        const text = all_ayat[261].text;
        const start = text.indexOf('كُرْسِيُّهُ');
        const found = [
            { ...ayah('2:256'), text: all_ayat[262].text, ranges: [] },
            // The same ayah found twice, with spaces and an overlap.
            { ...ayah('2:255'), text, ranges: [[start - 1, start + 4]] },
            { ...ayah('2:255'), text, ranges: [[start, start + 11], [1, 5]] },
        ];
        const link = readerLinks(found).surah(ayah('2:255'));
        expect(link).toMatch(/^#!\/surah\?id=2&ayat=255-256&match=1_4-[0-9a-z]+_b\.#ayah-255$/);
        const match = /match=([^#]*)/.exec(link)[1];
        const keys = parseAyat('255-256', 2);
        const ranges = parseMatch(match, keys);
        expect(ranges.get('2:255').map(([from, to]) => text.slice(from, to))).toEqual([text.slice(1, 5), text.slice(start, start + 11)]);
        expect(ranges.get('2:256')).toEqual([]);
        expect(parseMatch(match, parseAyat('255', 2)).size).toBe(0);
        expect(parseMatch(undefined, keys).size).toBe(0);
    });
});
