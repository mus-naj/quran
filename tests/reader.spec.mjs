import { allJuz, juzOfPage } from '../src/app/core/mushaf.mjs';
import { findInMushaf } from '../src/app/reader/reader-search.mjs';
import { readSettings, saveSettings } from '../src/app/reader/reader-settings.mjs';

describe('The reader index', function () {
    const places = (text) => findInMushaf(text).places.map((place) => place.href);
    const suwar = (text) => findInMushaf(text).suwar.map((surah) => surah.order);

    it('starts every juz at its known page', function () {
        expect(allJuz.map((item) => item.page)).toEqual([
            1, 22, 42, 62, 82, 102, 121, 142, 162, 182, 201, 222, 242, 262, 282,
            302, 322, 342, 362, 382, 402, 422, 442, 462, 482, 502, 522, 542, 562, 582,
        ]);
        expect([1, 21, 22, 581, 604].map(juzOfPage)).toEqual([1, 1, 2, 29, 30]);
    });

    it('lists surahs by name or number, the exact name first', function () {
        expect(suwar('').length).toBe(114);
        expect(suwar('سورة البقرة')).toEqual([2]);
        expect(suwar('بقره')).toEqual([2]);
        expect(suwar('ص')[0]).toBe(38);
        expect(suwar('٣٦')).toEqual([36]);
        expect(suwar('؟')).toEqual([]);
        expect(findInMushaf('٣٦').best).toBe('#!/surah?id=36#surah');
        expect(findInMushaf('300').best).toBe('#!/surah?page=300#surah');
    });

    it('finds an ayah, a page and a juz', function () {
        for (const text of ['البقرة 255', 'البقرة ٢٥٥', 'سورة البقرة آية 255', 'البقرة، الآية 255', '2:255', '٢ ٢٥٥']) {
            expect(findInMushaf(text).best).withContext(text).toBe('#!/surah?id=2#ayah-255');
        }
        expect(findInMushaf('آل عمران 5').best).toBe('#!/surah?id=3#ayah-5');
        expect(findInMushaf('صفحة ٤٢').best).toBe('#!/surah?page=42#surah');
        expect(findInMushaf('الجزء 30').best).toBe('#!/surah?page=582#surah');
        expect(places('ص 42')).toEqual(['#!/surah?id=38#ayah-42', '#!/surah?page=42#surah']);
    });

    it('opens nothing for a place that does not exist', function () {
        for (const text of ['البقرة 287', '2:0', '115:1', 'صفحة 605', 'جزء 31', '605', 'كلام']) {
            expect(findInMushaf(text).best).withContext(text).toBeUndefined();
        }
    });
});

describe('The reader settings', function () {
    const storage = (value) => () => ({ getItem: () => value, setItem: (key, text) => (value = text) });

    it('reads back what was saved', function () {
        const saved = { scale: 1.3, night: true, last: { label: 'سورة البقرة، صفحة 22', href: '#!/surah?id=2#page-22' } };
        const place = storage(null);
        saveSettings(place, saved);
        expect(readSettings(place)).toEqual(saved);
    });

    it('falls back when storage is blocked, damaged or holds another link', function () {
        const none = { scale: 1, night: false, last: undefined };
        const blocked = () => { throw new Error('blocked'); };
        expect(readSettings(blocked)).toEqual(none);
        expect(() => saveSettings(blocked, none)).not.toThrow();
        expect(readSettings(storage('{'))).toEqual(none);
        expect(readSettings(storage('{"scale":90,"last":{"label":"x","href":"javascript:alert(1)"}}'))).toEqual(none);
    });
});
