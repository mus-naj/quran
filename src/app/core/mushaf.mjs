// Where every ayah sits in the 604-page Madinah mushaf, and links that open the reader with chosen ayat marked.
import { toLatin } from './numerals.mjs';
import { all_ayat, all_suwar } from './quran-engine.mjs';

// The ID of the first ayah of every page, from the Hafs data (v18) of the King Fahd Quran Complex. Its page ends
// follow the complex's later prints. The 1405 AH print, which some sites and apps still follow, ends 25 pages at
// another ayah: 5:77 is on page 120 here and on page 121 there.
const PAGE_STARTS = [
    1, 8, 13, 24, 32, 37, 45, 56, 65, 69, 77, 84, 91, 96, 101, 109, 113, 120, 127, 134, 142, 149, 153, 161, 171, 177,
    184, 189, 194, 198, 204, 210, 218, 223, 227, 232, 238, 241, 245, 253, 256, 260, 264, 267, 272, 277, 282, 289, 290,
    294, 303, 309, 316, 323, 331, 339, 346, 355, 364, 371, 377, 385, 394, 402, 409, 415, 426, 434, 442, 447, 451, 459,
    467, 474, 480, 488, 494, 500, 505, 508, 513, 517, 520, 527, 531, 538, 545, 553, 559, 568, 573, 580, 585, 588, 595,
    599, 607, 615, 621, 628, 634, 641, 648, 656, 664, 669, 672, 675, 679, 683, 687, 693, 701, 706, 711, 715, 720, 727,
    734, 740, 747, 753, 760, 765, 773, 778, 783, 790, 798, 808, 817, 825, 834, 842, 849, 858, 863, 871, 880, 884, 891,
    900, 908, 914, 920, 927, 932, 936, 941, 947, 955, 966, 977, 985, 992, 998, 1006, 1012, 1022, 1028, 1036, 1042,
    1050, 1059, 1075, 1085, 1092, 1098, 1104, 1110, 1114, 1118, 1125, 1133, 1142, 1150, 1161, 1169, 1177, 1186, 1194,
    1201, 1206, 1213, 1222, 1230, 1236, 1242, 1249, 1256, 1262, 1267, 1272, 1276, 1283, 1290, 1297, 1304, 1308, 1315,
    1322, 1329, 1335, 1342, 1347, 1353, 1358, 1365, 1371, 1379, 1385, 1390, 1398, 1407, 1418, 1426, 1435, 1443, 1453,
    1462, 1471, 1479, 1486, 1493, 1502, 1511, 1519, 1527, 1536, 1545, 1555, 1562, 1571, 1582, 1591, 1601, 1611, 1619,
    1627, 1634, 1640, 1649, 1660, 1666, 1675, 1683, 1692, 1700, 1708, 1713, 1721, 1726, 1736, 1742, 1750, 1756, 1761,
    1769, 1775, 1784, 1793, 1803, 1818, 1834, 1854, 1873, 1893, 1908, 1916, 1928, 1936, 1944, 1956, 1966, 1974, 1981,
    1989, 1995, 2004, 2012, 2020, 2030, 2037, 2047, 2057, 2068, 2079, 2088, 2096, 2105, 2116, 2126, 2134, 2145, 2156,
    2161, 2168, 2175, 2186, 2194, 2202, 2215, 2224, 2238, 2251, 2262, 2276, 2289, 2302, 2315, 2327, 2346, 2361, 2386,
    2400, 2413, 2425, 2436, 2447, 2462, 2474, 2484, 2494, 2508, 2519, 2528, 2541, 2556, 2565, 2574, 2585, 2596, 2601,
    2611, 2619, 2626, 2634, 2642, 2651, 2660, 2668, 2674, 2691, 2701, 2716, 2733, 2748, 2763, 2778, 2792, 2802, 2812,
    2819, 2823, 2828, 2835, 2845, 2850, 2853, 2858, 2867, 2876, 2888, 2899, 2911, 2923, 2933, 2952, 2972, 2993, 3016,
    3044, 3069, 3092, 3116, 3139, 3160, 3173, 3182, 3195, 3204, 3215, 3223, 3236, 3248, 3258, 3266, 3274, 3281, 3288,
    3296, 3303, 3312, 3323, 3330, 3337, 3347, 3355, 3364, 3371, 3379, 3386, 3393, 3404, 3415, 3425, 3434, 3442, 3451,
    3460, 3470, 3481, 3489, 3498, 3504, 3515, 3524, 3534, 3540, 3549, 3556, 3564, 3569, 3577, 3584, 3588, 3596, 3607,
    3614, 3621, 3629, 3638, 3646, 3655, 3664, 3672, 3679, 3691, 3699, 3705, 3718, 3733, 3746, 3760, 3776, 3789, 3813,
    3840, 3865, 3891, 3915, 3942, 3971, 3987, 3997, 4013, 4032, 4054, 4064, 4069, 4080, 4090, 4099, 4106, 4115, 4126,
    4133, 4141, 4150, 4159, 4167, 4174, 4183, 4192, 4200, 4211, 4219, 4230, 4239, 4248, 4257, 4265, 4273, 4283, 4288,
    4295, 4304, 4317, 4324, 4336, 4348, 4359, 4373, 4386, 4399, 4415, 4433, 4454, 4474, 4487, 4496, 4506, 4516, 4525,
    4531, 4539, 4546, 4557, 4565, 4575, 4584, 4593, 4599, 4607, 4612, 4617, 4624, 4631, 4646, 4666, 4682, 4706, 4727,
    4750, 4767, 4785, 4811, 4829, 4853, 4874, 4896, 4920, 4943, 4971, 4996, 5030, 5056, 5079, 5087, 5094, 5100, 5105,
    5111, 5116, 5126, 5130, 5136, 5143, 5151, 5156, 5162, 5169, 5178, 5186, 5193, 5200, 5209, 5218, 5223, 5230, 5237,
    5242, 5254, 5268, 5288, 5314, 5332, 5359, 5386, 5416, 5430, 5448, 5461, 5476, 5495, 5514, 5543, 5571, 5597, 5617,
    5642, 5673, 5703, 5729, 5759, 5799, 5830, 5853, 5882, 5909, 5932, 5959, 5990, 6016, 6042, 6068, 6093, 6119, 6136,
    6152, 6177, 6194, 6208, 6222,
];

export const PAGE_COUNT = PAGE_STARTS.length;

const surahStarts = [];
all_ayat.forEach((ayah, index) => {
    if (ayah.verse_id === 1) surahStarts[ayah.sura_id] = index;
});

const ayahCount = (surah) => all_suwar[surah - 1]?.['number of ayat'] ?? 0;

export function pageOf(surah, verse) {
    const id = surahStarts[surah] + verse;
    let low = 0;
    let high = PAGE_COUNT - 1;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (PAGE_STARTS[middle] <= id) low = middle;
        else high = middle - 1;
    }
    return low + 1;
}

export function ayatOfPage(page) {
    return all_ayat.slice(PAGE_STARTS[page - 1] - 1, page < PAGE_COUNT ? PAGE_STARTS[page] - 1 : undefined);
}

// The first ayah of every juz. In this mushaf each juz also starts at the top of a page.
const JUZ_STARTS = [
    [1, 1], [2, 142], [2, 253], [3, 93], [4, 24], [4, 148], [5, 82], [6, 111], [7, 88], [8, 41],
    [9, 93], [11, 6], [12, 53], [15, 1], [17, 1], [18, 75], [21, 1], [23, 1], [25, 21], [27, 56],
    [29, 46], [33, 31], [36, 28], [39, 32], [41, 47], [46, 1], [51, 31], [58, 1], [67, 1], [78, 1],
];

export const allJuz = JUZ_STARTS.map(([surah, verse], index) => ({
    juz: index + 1, surah, verse, page: pageOf(surah, verse),
}));

export function juzOfPage(page) {
    return allJuz.findLast((item) => item.page <= page).juz;
}

/** The ayat in the order given, split where the page changes. */
export function groupByPage(ayat) {
    const pages = [];
    for (const ayah of ayat) {
        const page = pageOf(ayah.sura_id, ayah.verse_id);
        if (pages.at(-1)?.page !== page) pages.push({ page, ayat: [] });
        pages.at(-1).ayat.push(ayah);
    }
    return pages;
}

export const ayahKey = (surah, verse) => surah + ':' + verse;

/**
 * The ayat named by a link, as «surah:verse» keys: «2:255,2:285-286», or «255,285-286» when the link names the surah.
 * Anything that is not an ayah is left out.
 */
export function parseAyat(text, surah) {
    const keys = new Set();
    for (const part of toLatin(String(text ?? '')).split(/[,،]/)) {
        const match = /^\s*(?:(\d{1,3}):)?(\d{1,3})(?:-(\d{1,3}))?\s*$/.exec(part);
        if (!match) continue;
        const chapter = Number(match[1] ?? surah);
        const first = Math.max(1, Number(match[2]));
        const last = Math.min(Number(match[3] ?? match[2]), ayahCount(chapter));
        for (let verse = first; verse <= last; verse++) keys.add(ayahKey(chapter, verse));
    }
    return keys;
}

/** The shortest text that parseAyat reads back, with surah numbers unless all the ayat are in the given surah. */
export function formatAyat(ayat, surah) {
    const sorted = [...ayat].sort((a, b) => a.sura_id - b.sura_id || a.verse_id - b.verse_id);
    const ranges = [];
    for (const { sura_id, verse_id } of sorted) {
        const previous = ranges.at(-1);
        if (previous?.surah === sura_id && verse_id <= previous.last + 1) previous.last = verse_id;
        else ranges.push({ surah: sura_id, first: verse_id, last: verse_id });
    }
    return ranges
        .map(
            (range) =>
                (range.surah === surah ? '' : range.surah + ':') +
                range.first +
                (range.last > range.first ? '-' + range.last : ''),
        )
        .join(',');
}

/** Ranges of characters in order, without overlaps and without the spaces at their ends. */
export function mergeRanges(text, ranges) {
    const merged = [];
    for (const range of ranges) {
        let [start, end] = range;
        while (start < end && /\s/.test(text[start])) start++;
        while (end > start && /\s/.test(text[end - 1])) end--;
        if (end > start) merged.push([start, end]);
    }
    merged.sort((a, b) => a[0] - b[0]);
    return merged.reduce((all, [start, end]) => {
        const previous = all.at(-1);
        if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
        else all.push([start, end]);
        return all;
    }, []);
}

/**
 * The «ayat» and «match» of a link. match holds, for each ayah of the list in order, the start and length in base 36 of
 * the parts that matched a search: «3c_6-5a_4.0_8» is two parts of the first ayah and one of the second.
 */
export function foundParams(found, surah) {
    const byKey = new Map();
    for (const ayah of found) {
        const key = ayahKey(ayah.sura_id, ayah.verse_id);
        const ranges = [...(byKey.get(key)?.ranges ?? []), ...(ayah.ranges ?? [])];
        byKey.set(key, { ...ayah, ranges });
    }
    const list = [...byKey.values()].sort((a, b) => a.sura_id - b.sura_id || a.verse_id - b.verse_id);
    const matches = list.map((ayah) => mergeRanges(ayah.text ?? '', ayah.ranges)
        .map(([start, end]) => start.toString(36) + '_' + (end - start).toString(36))
        .join('-'));
    return '&ayat=' + formatAyat(list, surah) + (matches.some(Boolean) ? '&match=' + matches.join('.') : '');
}

/** The matched parts by «surah:verse» key; none when the text does not belong to these ayat. */
export function parseMatch(text, keys) {
    const groups = String(text ?? '').split('.');
    if (!text || groups.length !== keys.size) return new Map();
    return new Map([...keys].map((key, index) => [
        key,
        [...groups[index].matchAll(/([0-9a-z]+)_([0-9a-z]+)/g)].map(([, start, length]) =>
            [parseInt(start, 36), parseInt(start, 36) + parseInt(length, 36)]),
    ]));
}

/**
 * Links from a list of found ayat to the reader, marking the others that were found in the same surah or page.
 * An ayah can carry the ranges of its text that matched.
 */
export function readerLinks(found) {
    const collect = (groupOf) => {
        const groups = new Map();
        for (const ayah of found) {
            const group = groupOf(ayah);
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(ayah);
        }
        return groups;
    };
    const surahs = collect((ayah) => ayah.sura_id);
    const pages = collect((ayah) => pageOf(ayah.sura_id, ayah.verse_id));
    const surahLists = new Map([...surahs].map(([surah, ayat]) => [surah, foundParams(ayat, surah)]));
    const pageLists = new Map([...pages].map(([page, ayat]) => [page, foundParams(ayat)]));
    return {
        surah(ayah) {
            const list = surahLists.get(ayah.sura_id) ?? foundParams([ayah], ayah.sura_id);
            return '#!/surah?id=' + ayah.sura_id + list + '#ayah-' + ayah.verse_id;
        },
        page(ayah) {
            const page = pageOf(ayah.sura_id, ayah.verse_id);
            return '#!/surah?page=' + page + (pageLists.get(page) ?? foundParams([ayah]));
        },
    };
}
