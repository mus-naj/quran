/** Arabic counted nouns: [one, two, 3–10, 11–99, whole hundreds], the last three after the number itself. */
const PLACES = ['موضع واحد', 'موضعين', 'مواضع', 'موضعاً', 'موضع'];
const AYAT = ['آية واحدة', 'آيتين', 'آيات', 'آية', 'آية'];
const GROUPS = ['مجموعة واحدة', 'مجموعتين', 'مجموعات', 'مجموعة', 'مجموعة'];
const TEXTS = ['نص واحد', 'نصان', 'نصوص', 'نصاً', 'نص'];
const DIFFERENT_TEXTS = ['نص واحد', 'نصان مختلفان', 'نصوص مختلفة', 'نصاً مختلفاً', 'نص مختلف'];

export function counted(number, [one, two, few, many, hundreds]) {
    if (number === 1) return one;
    if (number === 2) return two;
    const rest = number % 100;
    return number + ' ' + (rest >= 3 && rest <= 10 ? few : rest >= 11 ? many : hundreds);
}

/**
 * The counts of the results in sentences.
 * stats: QuranResults.summary(); crossAyah: a result can be several successive ayat; filtered: a filter is chosen.
 * A count that repeats another one is left out: without collected words, every place has one text.
 */
export function describeCounts(stats, { crossAyah = false, filtered = false } = {}) {
    if (!stats.occurrences) return ['لا توجد مواضع تطابق بحثك.'];
    const lines = [
        'وجدنا ما يطابق بحثك في ' + counted(stats.occurrences, PLACES) + '، ضمن ' +
            (crossAyah
                ? counted(stats.groups, GROUPS) + ' من الآيات المتتالية، تضم ' + counted(stats.ayat, AYAT)
                : counted(stats.ayat, AYAT)) + '.',
    ];
    const total = stats.values === stats.occurrences ? '' : 'في هذه المواضع ' + counted(stats.values, TEXTS);
    if (stats.distinctValues === stats.values) {
        if (stats.values > 1) lines.push((total ? total + '، ' : '') + 'لا يتكرر أي نص منها.');
        else if (total) lines.push(total + '.');
    } else if (stats.distinctValues === 1) {
        lines.push(total ? total + '، وكلها النص نفسه.' : 'النص المطابق هو نفسه في كل المواضع.');
    } else {
        lines.push(
            (total ? total + '، وإذا' : 'إذا') + ' حذفنا المكرر يبقى ' + counted(stats.distinctValues, DIFFERENT_TEXTS) +
                ' (اختلاف الحركات يُحسب اختلافاً).',
        );
    }
    if (crossAyah && stats.groups > 1) lines.push('قد تشترك مجموعتان في آية، وتُعدّ هذه الآية مرة واحدة.');
    if (filtered) lines.push('هذه الأعداد للنتائج التي اخترتها في التصفية فقط.');
    return lines;
}
