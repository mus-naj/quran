import { all_ayat } from '../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';

describe('QuranRoots', function () {
    var data = {
        roots: ['علم', 'ملك', 'يمن', 'أمن'],
        lemmas: [['عِلْم', 0, 'N'], ['عَلِمَ', 0, 'V'], ['مُلْك', 1, 'N'], ['مَلِك', 1, 'N'], ['يَمِين', 2, 'N'], ['إِيمان', 3, 'VN']],
        forms: [
            [['عِلْمٍ', 0, [256 * 10 + 2, 256 * 11]], ['عِلْمٌ', 0, [256 * 12 + 1]], ['عَلِمَ', 1, [256 * 13]]],
            [['مُلْكُ', 2, [256 * 20]], ['مَلِكِ', 3, [3]]],
            [['أَيْمَانِهِمْ', 4, [256 * 30 + 1]]],
            [['إِيمَانِهِمْ', 5, [256 * 31 + 2]]]
        ],
        lookup: {'علم': [[0, 4]], 'ملك': [[1, 2]], 'ايمانهم': [[2, 1], [3, 1]]}
    };
    var index;
    beforeEach(function () { index = new QuranRoots.RootIndex(data); });

    it('normalises spelling for lookup and keeps every letter and harakah for the model', function () {
        expect(QuranRoots.normalizeWord('ٱلصَّلَوٰةَ')).toBe('الصلوه');
        expect(QuranRoots.normalizeWord('إِيمَانٌ')).toBe('ايمان');
        var t = QuranRoots.modelText('عَلَّمَ');
        expect(t.indexOf('\u0651')).toBeLessThan(t.lastIndexOf('\u064E'));  // shadda always before the vowel
        expect(QuranRoots.modelText('عَلَّمَ'.replace('\u0651\u064E', '\u064E\u0651'))).toBe(QuranRoots.modelText('عَلَّمَ'));
        expect(Array.from(QuranRoots.modelText('عِلْم')).length).toBe(5);
    });

    it('accepts a root typed with spaces and finds the root of a Quran word', function () {
        expect(index.candidates('ع ل م').candidates.map(function (c) { return c.root; })).toEqual(['علم']);
        expect(index.candidates('علم').candidates[0].root).toBe('علم');
    });

    it('offers one vowelling per word and lets typed harakat choose', function () {
        var plain = index.candidates('علم');
        expect(plain.vowellings.map(function (v) { return v.text; })).toEqual(['عِلْمٍ', 'عَلِمَ']);
        expect(plain.vowellings[0].count).toBe(3);
        expect(index.candidates('عَلِمَ').vowellings.length).toBe(1);
        expect(index.candidates('مُلك').vowellings.map(function (v) { return v.lemma; })).toEqual(['مُلْك']);
    });

    it('uses the typed hamza to decide between roots with the same letters', function () {
        expect(index.candidates('ايمانهم').candidates.map(function (c) { return c.root; })).toEqual(['يمن', 'أمن']);
        expect(index.candidates('إيمانهم').candidates.map(function (c) { return c.root; })).toEqual(['أمن']);
        expect(index.candidates('أيمانهم').candidates.map(function (c) { return c.root; })).toEqual(['يمن']);
    });

    it('asks for the model only when nothing matched exactly', function () {
        expect(index.candidates('مكتبة').needsModel).toBe(true);
        expect(index.candidates('علم').needsModel).toBe(false);
    });

    it('lists the ayat of the chosen forms and builds a whole-word search link', function () {
        var forms = index.details(0).lemmas[0].forms;
        var ayat = QuranRoots.ayatFor(forms, all_ayat);
        expect(ayat.map(function (a) { return a.index; })).toEqual([10, 11, 12]);
        expect(ayat[0].parts.filter(function (p) { return p.mark; }).length).toBe(1);
        expect(decodeURIComponent(QuranRoots.searchLink(forms))).toBe('#!/search?s=(?:(?<= )عِلْمٍ(?= )|(?<= )عِلْمٌ(?= ))');
        const link = new URLSearchParams(QuranRoots.searchLink(forms, 'علم', 'العلم', ['عِلْم']).split('?')[1]);
        expect(JSON.parse(link.get('qb'))).toEqual([
            {type: 'root', value: 'العلم', root: 'علم', lemmas: ['عِلْم'], query: link.get('s')},
        ]);
    });
});
