// The one search box of the reader: a surah by name or number, an ayah, a page or a juz.
import { allJuz, PAGE_COUNT } from '../core/mushaf.mjs';
import { all_suwar } from '../core/quran-engine.mjs';
import { QuranQuestions } from '../core/quran-questions.mjs';

const chapters = all_suwar.map((surah) => ({ surah, name: QuranQuestions.normalize(surah.title) }));

/** Surahs with this name, the exact name first: «ص» is a surah and also a letter of other names. */
function byName(name) {
    const exact = (item) => item.name === name || item.name === 'ال' + name;
    return chapters
        .filter((item) => item.name.includes(name))
        .sort((a, b) => Number(exact(b)) - Number(exact(a)))
        .map((item) => ({ surah: item.surah, exact: exact(item) }));
}

export const surahHref = (order) => '#!/surah?id=' + order + '#surah';
export const pageHref = (page) => '#!/surah?page=' + page + '#surah';

function ayahPlace(surah, verse) {
    return verse >= 1 && verse <= surah?.['number of ayat']
        ? [{ label: 'سورة ' + surah.title + '، الآية ' + verse, href: '#!/surah?id=' + surah.order + '#ayah-' + verse }]
        : [];
}

function pagePlace(page) {
    return page >= 1 && page <= PAGE_COUNT ? [{ label: 'صفحة ' + page, href: pageHref(page) }] : [];
}

/**
 * What the text names: surahs for the list, places (an ayah, a page, a juz) to offer above it,
 * and the address that Enter opens.
 */
export function findInMushaf(text) {
    const query = QuranQuestions.normalize(text).replace(/^سوره /, '');
    if (!query) {
        // Text without a letter or a digit, such as «؟», names nothing.
        return { suwar: text.trim() ? [] : all_suwar, places: [], best: undefined };
    }

    let match = /^\d+$/.exec(query);
    if (match) {
        const suwar = all_suwar.filter((surah) => surah.order === Number(query));
        const places = pagePlace(Number(query));
        return { suwar, places, best: suwar.length ? surahHref(suwar[0].order) : places[0]?.href };
    }

    match = /^(\d+) (?:(?:ال)?ايه )?(\d+)$/.exec(query);
    if (match) {
        const surah = all_suwar[Number(match[1]) - 1];
        const places = ayahPlace(surah, Number(match[2]));
        return { suwar: surah ? [surah] : [], places, best: places[0]?.href };
    }

    match = /^(.*?) ?(\d+)$/.exec(query);
    const name = match ? match[1].replace(/ (?:ال)?ايه$/, '') : query;
    const found = byName(name);
    const places = [];
    if (match) {
        const number = Number(match[2]);
        const named = found.some((item) => item.exact) ? found.filter((item) => item.exact) : found;
        places.push(...named.flatMap((item) => ayahPlace(item.surah, number)).slice(0, 5));
        if (/^(?:ال)?(?:صفحه|ص)$/.test(name)) places.push(...pagePlace(number));
        if (/^(?:ال)?جزء$/.test(name) && allJuz[number - 1]) {
            places.push({ label: 'الجزء ' + number, href: pageHref(allJuz[number - 1].page) });
        }
    }
    const suwar = found.map((item) => item.surah);
    return {
        suwar,
        places,
        // An ayah or a page that does not exist must not open something else.
        best: match ? places[0]?.href : suwar.length ? surahHref(suwar[0].order) : undefined,
    };
}
