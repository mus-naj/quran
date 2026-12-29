import { counted, describeCounts } from '../src/app/search/results-summary.mjs';

const stats = (occurrences, groups, ayat, values, distinctValues) => ({ occurrences, groups, ayat, values, distinctValues });

describe('Counts of the results in words', () => {
    it('does not repeat a count', () => {
        expect(describeCounts(stats(2118, 1541, 1541, 2118, 617))).toEqual([
            'وجدنا ما يطابق بحثك في 2118 موضعاً، ضمن 1541 آية.',
            'إذا حذفنا المكرر يبقى 617 نصاً مختلفاً (اختلاف الحركات يُحسب اختلافاً).',
        ]);
    });
    it('gives the total of the texts when it differs from the places', () => {
        expect(describeCounts(stats(100, 90, 90, 300, 105))[1])
            .toBe('في هذه المواضع 300 نص، وإذا حذفنا المكرر يبقى 105 نصوص مختلفة (اختلاف الحركات يُحسب اختلافاً).');
    });
    it('tells groups of ayat from their ayat, and says when a filter is on', () => {
        const lines = describeCounts(stats(5, 5, 9, 5, 5), { crossAyah: true, filtered: true });
        expect(lines[0]).toBe('وجدنا ما يطابق بحثك في 5 مواضع، ضمن 5 مجموعات من الآيات المتتالية، تضم 9 آيات.');
        expect(lines[1]).toBe('لا يتكرر أي نص منها.');
        expect(lines.length).toBe(4);
    });
    it('covers one result, one repeated text and none', () => {
        expect(describeCounts(stats(1, 1, 1, 1, 1))).toEqual(['وجدنا ما يطابق بحثك في موضع واحد، ضمن آية واحدة.']);
        expect(describeCounts(stats(2, 2, 2, 2, 1))[1]).toBe('النص المطابق هو نفسه في كل المواضع.');
        expect(describeCounts(stats(0, 0, 0, 0, 0)).length).toBe(1);
    });
    it('follows the last two digits', () => {
        const forms = ['1', '2', 'few', 'many', 'hundreds'];
        expect([1, 2, 3, 10, 11, 99, 100, 102, 103, 111].map((number) => counted(number, forms).split(' ').pop()))
            .toEqual(['1', '2', 'few', 'few', 'many', 'many', 'hundreds', 'hundreds', 'few', 'many']);
    });
});
