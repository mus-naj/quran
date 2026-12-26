// Build data/quran-topics.json, the topics of every ayah, from a clone of
// https://github.com/mohamed-soubhi/QuranSubjectsIndex (data under CC BY 4.0).
// Usage: node scripts/build-ayah-topics.cjs /path/to/QuranSubjectsIndex
//
// Topics and references come from «معجم مواضيع القرآن الكريم» (Muhammad Fayez Kamel, reviewed by
// Dr. Ali Abu al-Khayr). Its first thirteen chapters often name only the first and last ayah of a passage
// («غزوة أحد: ٣/١٢١ و ١٢٨»). The second book of the same repository, «فهرس مواضيع القرآن الكريم», keeps such
// passages as ranges, so the ayat between are added only where that book has the very same range
// and a topic of the same meaning covers it. Nothing else is inferred.
const fs = require('node:fs');
const path = require('node:path');

const source = process.argv[2];
if (!source) throw new Error('Pass the folder of a QuranSubjectsIndex clone.');
const read = (file) => JSON.parse(fs.readFileSync(path.join(source, 'data', file), 'utf8'));
const book = read('mujam_curated.json').topics;
const second = read('quran_topics.json').topics;

const plain = (text) => text.normalize('NFC').replace(/[\u0640\u064B-\u065F\u0670]/g, '').replace(/\s+/g, ' ').trim();
// Drop the numbering of the printed book: «الباب الأول:», «أولاً ـ», «١ ـ», «جـ ـ», «ـ».
const ordinal = '(?:أولا|ثانيا|ثالثا|رابعا|خامسا|سادسا|سابعا|ثامنا|تاسعا|عاشرا)';
const cleanTitle = (title) => title.normalize('NFC')
    .replace(/^(?:الباب|الفصل)\s[^:]+:\s*/, '')
    .replace(new RegExp('^' + ordinal + '\u064B?\\s*ـ\\s*'), '')
    .replace(/^(?:[٠-٩]+|[أ-ي]ـ?)\s+ـ\s*/, '')
    .replace(/^ـ\s*/, '')
    .replace(/\s+/g, ' ').trim();

const common = new Set(['الله', 'تعالي', 'وما', 'من', 'في', 'علي', 'عن', 'الي', 'غير', 'ما', 'لا', 'به', 'هم']);
const stems = (title) => new Set(plain(title).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .split(/[^\u0621-\u064A]+/)
    .map((word) => word.replace(/^و(?=...)/, '').replace(/^ال(?=..)/, '').replace(/(?<=...)(?:هم|ها|ه|ات)$/, ''))
    .filter((word) => word.length > 2 && !common.has(word)));

// Every ayah of each topic of the second book, and the passages it prints as ranges.
const ranges = new Map();
const covered = second.map((topic, index) => new Set(topic.references.flatMap((reference) => reference.ayahs.flatMap((ayah) => {
    const [from, to] = Array.isArray(ayah) ? ayah : [ayah, ayah];
    if (to - from > 1) {
        const key = [reference.surah_number, from, to].join(':');
        ranges.set(key, [...ranges.get(key) || [], index]);
    }
    return Array.from({ length: to - from + 1 }, (_, step) => reference.surah_number * 1000 + from + step);
}))));
// The same topic under different words in the two books.
const synonyms = {
    'صفات المصلين': 'ماأعده الله لهم',
    'المطففون': '- التطفيف في الوزن',
    'كسبه': '- التطفيف في الوزن',
    'ما ألزمنا به تجاهه ﷺ': 'أدب المؤمنين معه ﷺ',
    'عناية الله بهم وتوليهم وإعدادهم': 'ولاية الله للمؤمنين',
    'منزلتهم وما أعده الله لهم': 'حياتهم عند الله',
    'جحود الأغنياء': '- المترفون',
    'غزوة حنين': '- الفضل الإلهي',
};

const single = (ref) => ref.valid && ref.ayah_from === ref.ayah_to;
let filled = 0;
const passages = (topic) => {
    // The last chapter prints its own ranges in brackets.
    if (topic.path[0].startsWith('الباب الرابع عشر')) return new Set();
    const pairs = topic.refs.slice(1).flatMap((to, index) => {
        const from = topic.refs[index];
        return single(from) && single(to) && from.surah_number === to.surah_number && to.ayah_from - from.ayah_from > 1
            ? [{ index, surah: from.surah_number, from: from.ayah_from, to: to.ayah_from }] : [];
    });
    const matches = (pair) => ranges.get([pair.surah, pair.from, pair.to].join(':')) || [];
    // The two books word a topic differently: accept a shared word, a listed synonym or repeated agreement.
    const agreement = new Map();
    pairs.flatMap(matches).forEach((match) => agreement.set(match, (agreement.get(match) || 0) + 1));
    const words = stems(topic.title);
    const similar = (index) => agreement.get(index) > 1 || second[index].title === synonyms[cleanTitle(topic.title)]
        || [...stems(second[index].title)].some((word) => words.has(word));
    const whole = (pair, index) => Array.from({ length: pair.to - pair.from + 1 }, (_, step) => pair.surah * 1000 + pair.from + step)
        .every((ayah) => covered[index].has(ayah));
    return new Set(pairs.filter((pair) => {
        const found = matches(pair);
        return found.some(similar) || found.length && second.some((_, index) => similar(index) && whole(pair, index));
    }).map(({ index }) => index));
};

const topics = book.map((topic) => {
    const joined = passages(topic);
    filled += joined.size;
    const ayat = new Set();
    topic.refs.forEach((ref, index) => {
        if (!ref.valid) return;
        const last = joined.has(index) ? topic.refs[index + 1].ayah_from : ref.ayah_to;
        for (let ayah = ref.ayah_from; ayah <= last; ayah += 1) ayat.add(ref.surah_number * 1000 + ayah);
    });
    return {
        id: Number(topic.id.slice(1)),
        parent: topic.parent ? Number(topic.parent.slice(1)) : null,
        title: cleanTitle(topic.title),
        ayat,
    };
});

// Some titles only make sense under their heading: «أصحابها ومنازلهم» becomes «الجنة: أصحابها ومنازلهم».
// Long headings get a short name here.
const shortHeadings = {
    'أسماء من جاء ذكرهم في القرآن': '',
    'أهل الكتاب والإيمان': 'أهل الكتاب',
    'إثبات نبوته ﷺ وصدق ما جاء به': 'النبي ﷺ',
    'الجاهلون بالدين': 'الجاهلون بالدين',
    'الموت حقيقة تكوينية حتمية': 'الموت',
    'النار': 'النار',
    'النكاح ضبطه وحرمته وبيان الفواحش': 'المحرمات',
    'بنو إسرائيل والنبوة': 'بنو إسرائيل',
    'بنو اسرائيل (اليهود)': 'بنو إسرائيل',
    'بيان العمل الفاسد': 'العمل الفاسد',
    'تكليفهم وتنوع وظائفهم': 'الملائكة',
    'حدود علاقة المؤمنين بهم': 'علاقة المؤمنين باليهود',
    'حدودها وضوابطها': 'الدعوة إلى الله',
    'شرعية الصلاة وأداءها': 'الصلاة',
    'علاجات أسرية': 'الأسرة',
    'علاقة المؤمن بالله عز وجل': 'علاقة المؤمن بالله',
    'في الفرد': 'أخلاق الفرد',
    'في المجتمع': 'أخلاق المجتمع',
    'مشاهد من الآخرة والثواب والعقاب': 'اليوم الآخر',
    'مفهوم الإيمان وبيانه': 'الإيمان',
    'مفهوم الجهاد في الإسلام': 'الجهاد',
    'موقف المؤمنين منهم': 'موقف المؤمنين من الكافرين',
    'ولي الأمر أو الخليفة': 'ولي الأمر',
    'وصايا تنهض بالمجتمع الإيماني وتصونه': 'المجتمع',
};
const headings = {
    'الإيمان به واتقائه': 'اليوم الآخر',
    'من خلال السلوك والعمل': 'العمل الصالح',
    'من خلال الخلق الحسن والتحلي به': 'العمل الصالح',
    'التحذير من اتباعه': 'الشيطان',
    'التعريف بالمؤمنين منهم': 'أهل الكتاب',
    'النهي عن نصرهم': 'موقف المؤمنين من الكافرين',
    'إنفاقه': 'المال',
    'بيان شركهم بالله': 'النصارى',
    'تحديد المسؤولية والجزاء بالعمل': 'اليوم الآخر',
    'تكليفهم وتذكيرهم بفضله تعالى عليهم': 'بنو إسرائيل',
    'جرأتهم على الله ونقض العهد': 'النصارى',
    'جهله وجحود نعمه تعالى': 'الإنسان',
    'تكريمه وإنعام الله عليه': 'الإنسان',
    'رجال الدين عندهم': 'النصارى',
    'سوء عاقبتهم وغضب الله عليهم': 'بنو إسرائيل',
    'صفات من يتولاهم': 'علاقة المؤمنين باليهود',
    'طاعتهم الله والتزام أمره تعالى': 'الملائكة',
    'عبادتهم لغير الله وتصوير زيف وضعف ما يعبدون': 'المشركون',
    'افتراؤهم على الله وتكذيبهم وجدالهم': 'الكافرون',
    'عناية الله بهم وتوليهم وإعدادهم': 'المؤمنون',
    'ما وعدهم الله به وأعده لهم في الدنيا والآخرة': 'المؤمنون',
    'كسبه': 'المال',
    'لا عهد لهم': 'بنو إسرائيل',
    'منزلتهم وما أعده الله لهم': 'الشهداء',
    'مثال من لا يستجيب لله': 'الكافرون',
    'وجوب الإعراض عنهم': 'موقف المؤمنين من الكافرين',
};
const standalone = new Set(['لا إكراه في الدين', 'فرعون', 'لقمان وحكمته']);
const topicsById = new Map(topics.map((topic) => [topic.id, topic]));
const topicOf = (id) => topicsById.get(id);
const parents = new Map();
topics.forEach(({ title, parent }) => parents.set(title, (parents.get(title) || new Set()).add(topicOf(parent)?.title)));
const dependent = ({ title, parent }) => {
    if (standalone.has(title)) return false;
    const words = plain(title).split(' ').filter((word) => !/^(?:الله|لله|إله|فيه)$/.test(word)).slice(0, 2);
    return parents.get(title).size > 1 || /^أسماؤ/.test(topicOf(parent)?.title) ||
        !/ﷺ|صلى الله|تعالى|عليهما? السلام/.test(title) && words.some((word) => /..(?:ه|ها|هم|هن)$/.test(word));
};
const withHeading = (heading, title) => {
    if (!heading) return title;
    const named = title.match(/^أسماؤ(?:ه|ها)$/);
    return named ? 'أسماء ' + heading : heading + ': ' + title;
};
const fullTitle = (topic) => {
    if (Object.hasOwn(headings, topic.title)) return withHeading(headings[topic.title], topic.title);
    const parent = topicOf(topic.parent);
    return parent?.parent && dependent(topic) ? withHeading(headingOf(parent), topic.title) : topic.title;
};
const headingOf = (topic) => Object.hasOwn(shortHeadings, topic.title) ? shortHeadings[topic.title] : fullTitle(topic);
const chapter = (topic) => topic.parent ? chapter(topicOf(topic.parent)) : topic;
// The book prints a few topics twice; keep one entry with the references of both.
const merged = new Map();
topics.filter(({ ayat }) => ayat.size).forEach((topic) => {
    const title = fullTitle(topic);
    const key = chapter(topic).id + title;
    const entry = merged.get(key) || { id: topic.id, chapter: chapter(topic).id, title, ayat: new Set() };
    topic.ayat.forEach((ayah) => entry.ayat.add(ayah));
    merged.set(key, entry);
});
const references = (ayat) => {
    const refs = {};
    [...ayat].sort((a, b) => a - b).forEach((value) => {
        const list = refs[Math.floor(value / 1000)] ||= [];
        const previous = list.at(-1);
        if (previous && previous[1] === value % 1000 - 1) previous[1] += 1;
        else list.push([value % 1000, value % 1000]);
    });
    return Object.fromEntries(Object.entries(refs).map(([surah, list]) =>
        [surah, list.map(([from, to]) => from === to ? from : [from, to])]));
};
const output = {
    version: 1,
    source: {
        title: 'معجم مواضيع القرآن الكريم',
        author: 'محمد فايز كامل',
        reviewer: 'الدكتور علي أبو الخير',
        data: 'https://github.com/mohamed-soubhi/QuranSubjectsIndex',
        license: 'https://creativecommons.org/licenses/by/4.0/',
    },
    chapters: topics.filter(({ parent }) => !parent).map(({ id, title }) => ({ id, title })),
    topics: [...merged.values()].map(({ ayat, ...topic }) => ({ ...topic, refs: references(ayat) })),
};
const lines = output.topics.map((topic) => '  ' + JSON.stringify(topic)).join(',\n');
const { topics: _, ...head } = output;
fs.writeFileSync(path.join(__dirname, '../data/quran-topics.json'),
    JSON.stringify(head).slice(0, -1) + ',"topics":[\n' + lines + '\n]}\n');
console.log(`${output.topics.length} topics in ${output.chapters.length} chapters; ${filled} passages filled.`);
