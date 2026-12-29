/*
 * The phrasings that the search assistant supports without interpretation.
 *
 * Every phrase below has one fixed meaning: the same wording always gives the same search parts, and the quoted
 * texts and numbers go into them exactly as typed. planRequest() answers these requests by itself, so they need no
 * model; any other wording is left to the downloaded planner model. suggest() completes what the user types to one
 * of these phrases, and to words that the Quran really has. «تتبعها» after a phrase adds a next part, from PARTS.
 * A word or phrase of the Quran typed by itself is a request too.
 *
 * intent names the planner's intent with the same meaning (ml/arabic-planner/catalog.json); tests compare the two.
 * Phrases that the planner does not know have a name, or are about roots.
 */
import { all_ayat, all_suwar, QuranSearchBlocks } from '../core/quran-engine.mjs';
import { toLatin } from '../core/numerals.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { completeRelated, hasRelated } from '../core/related-words.mjs';
import { canChooseRoots, joinRootLetters, knownRoot, occurs, readRequest } from './assistant-roots.mjs';

const MARKS = [
    ['فتحة', 'َ'], ['كسرة', 'ِ'], ['ضمة', 'ُ'], ['سكون', 'ْ'],
    ['تنوين فتح', 'ً'], ['تنوين كسر', 'ٍ'], ['تنوين ضم', 'ٌ'],
];

/** Conditions that can follow any phrase. */
const SETTINGS = [
    ['searchFromBeginning', 'في بداية الآية فقط'],
    ['searchOnEnd', 'في نهاية الآية فقط'],
    ['removeLastHarakah', 'جمع النتائج دون الحركة الأخيرة'],
];
/** Conditions that can follow a phrase with a list of choices. */
const LIST_MODES = [
    ['whole', 'مطابقة الخيارات ككلمات كاملة'],
    ['contains', 'مطابقة الخيارات كأجزاء من كلمة'],
    ['starts', 'مطابقة الخيارات كبدايات كلمات'],
    ['ends', 'مطابقة الخيارات كنهايات كلمات'],
];

/** Word limits of the whole search. */
const LIMITS = [
    ['whole', 'مطابقة البحث كله ككلمات كاملة'],
    ['starts', 'مطابقة البحث كله من بداية كلمة'],
    ['ends', 'مطابقة البحث كله حتى نهاية كلمة'],
];

const text = (value, matchMode = 'contains') => ({ type: 'text', value, matchMode });
const between = (q, gapMode, more = {}) => ({ type: 'between', value: q[0], endValue: q[1], gapMode, ...more });
const either = { order: 'either' };
const list = (values) => values.map((value) => ({ value }));

/*
 * Slots. Quoted: {text} any text, {word} one word, {phrase} two words or more, {start} and {end} parts of a word,
 * {letter}, {root}, {near} a word whose related words are searched for, {lemmas} 1 to 10 words of that root, {choices} 2 to 10 texts, {excluded} 1 to 10 texts, {roots} 2 to 10 roots joined by «و».
 * Numbers: {words} {gap} {letters} {surah} {ayah}.
 * keywords: other words that should bring the phrase up. also: other wordings with the same meaning.
 */
const PHRASES = [
    { intent: 'text_whole', say: 'ابحث عن كلمة {word} كاملة', build: (q) => [text(q[0], 'whole')], keywords: 'مستقلة لفظ' },
    { root: true, say: 'ابحث عن كلمات من جذر {root}', keywords: 'مشتقات اشتقاق أصل صيغ' },
    { root: true, say: 'ابحث عن كلمات من جذر {root} بصيغة {lemmas}', build: chosenLemmas, keywords: 'صيغ تشكيل بعض كلمات الجذر' },
    { intent: 'text_contains', say: 'ابحث عن نص {text}', build: (q) => [text(q[0])], keywords: 'آيات يحتوي جزء', also: ['ابحث عن {text}'] },
    { name: 'related', say: 'ابحث عن كلمات متقاربة مع {near}', build: related, keywords: 'قريبة المعنى مترادفة مرادفات شبيهة معنى',
        also: ['ابحث عن كلمات متقاربة المعنى مع {near}', 'ابحث عن الكلمات المتقاربة مع {near}', 'ابحث عن كلمات قريبة من {near}', 'كلمات متقاربة مع {near}', 'كلمات قريبة من {near}'] },
    { intent: 'context_after', say: 'اجمع {words} كلمات بعد {text}', build: (q, n) => [{ type: 'context', value: q[0], count: n[0], direction: 'after' }], keywords: 'تلي التالية تكرار' },
    { intent: 'context_before', say: 'اجمع {words} كلمات قبل {text}', build: (q, n) => [{ type: 'context', value: q[0], count: n[0], direction: 'before' }], keywords: 'تسبق السابقة تكرار' },
    { intent: 'text_starts', say: 'ابحث عن كلمات تبدأ بـ {start}', build: (q) => [text(q[0], 'starts')], keywords: 'بداية أول' },
    { intent: 'text_ends', say: 'ابحث عن كلمات تنتهي بـ {end}', build: (q) => [text(q[0], 'ends')], keywords: 'نهاية آخر' },
    { intent: 'text_phrase', say: 'ابحث عن العبارة الكاملة {phrase}', build: (q) => [text(q[0], 'phrase')], keywords: 'جملة' },
    { intent: 'alternatives', say: 'أريد أحد هذه الخيارات: {choices}', build: (q, n, matchMode) => [{ type: 'alternatives', matchMode, choices: list(q) }], keywords: 'أو بدائل', also: ['أريد أحد الخيارين {choices}'] },
    { intent: 'exclude_verse', say: 'ابحث عن {text} واستبعد الآيات التي تحتوي الكلمة {excluded}', build: (q, n, matchMode) => [text(q[0]), { type: 'exclude', scope: 'verse', matchMode, choices: list(q.slice(1)) }], keywords: 'شرط استبعاد بدون دون استثناء حذف ليس', also: ['ابحث عن {text} واستبعد الآيات التي تحتوي {excluded}'] },
    { intent: 'exclude_word', say: 'ابحث عن {text} واستبعد الكلمات المطابقة التي تحتوي {excluded}', build: (q, n, matchMode) => [text(q[0]), { type: 'exclude', scope: 'word', matchMode, choices: list(q.slice(1)) }], keywords: 'شرط استبعاد بدون دون استثناء حذف', also: ['ابحث عن {text} واستبعد الكلمات المطابقة التي فيها {excluded}'] },

    { intent: 'between_adjacent', say: 'ابحث عن {text} ثم {text} متجاورتين', build: (q) => [between(q, 'adjacent')], keywords: 'مباشرة' },
    { intent: 'between_any', say: 'أريد المسافة بين عبارتين {text} ثم {text} كلمة أو أكثر', build: (q) => [between(q, 'atLeastOne')], keywords: 'بينهما فاصل' },
    { name: 'between_or_adjacent', say: 'ابحث عن {text} ثم {text} متجاورتين أو بينهما كلمة أو أكثر', build: (q) => [between(q, 'any')], keywords: 'المسافة عبارتين' },
    { name: 'between_or_adjacent', say: 'ابحث عن {text} ثم {text} متجاورتين أو بينهما كلمة أو أكثر، بأي ترتيب', build: (q) => [between(q, 'any', either)] },
    { intent: 'between_exact', say: 'ابحث عن {text} ثم {text} بينهما {gap} كلمات بالضبط', build: (q, n) => [between(q, 'exact', { gapCount: n[0] })], keywords: 'المسافة فاصل' },
    { intent: 'between_range', say: 'ابحث عن {text} ثم {text} بينهما من {gap} إلى {gap} كلمات', build: (q, n) => [between(q, 'range', { gapMin: n[0], gapMax: n[1] })], keywords: 'المسافة فاصل' },
    { intent: 'between_either', say: 'ابحث عن {text} و {text} بأي ترتيب وبينهما {gap} كلمات بالضبط', build: (q, n) => [between(q, 'exact', { gapCount: n[0], ...either })], keywords: 'المسافة' },
    { intent: 'between_adjacent_either', say: 'ابحث عن {text} ثم {text} متجاورتين، بأي ترتيب', build: (q) => [between(q, 'adjacent', either)] },
    { intent: 'between_any_either', say: 'أريد المسافة بين عبارتين {text} ثم {text} كلمة أو أكثر، بأي ترتيب', build: (q) => [between(q, 'atLeastOne', either)] },
    { intent: 'between_range_either', say: 'ابحث عن {text} ثم {text} بينهما من {gap} إلى {gap} كلمات، بأي ترتيب', build: (q, n) => [between(q, 'range', { gapMin: n[0], gapMax: n[1], ...either })] },
    { intent: 'unknown_word', say: 'ابحث عن {text} ثم كلمة واحدة غير محددة ثم {text}', build: (q) => [text(q[0]), { type: 'word' }, text(q[1])], keywords: 'مجهولة' },
    { intent: 'unknown_words', say: 'ابحث عن {text} ثم كلمة أو أكثر غير محددة ثم {text}', build: (q) => [text(q[0]), { type: 'words' }, text(q[1])], keywords: 'مجهولة' },
    { intent: 'capture_between', say: 'اجمع {words} كلمات بين {text} ثم {text}', build: (q, n) => [text(q[0]), { type: 'capture', count: n[0] }, text(q[1])], keywords: 'تكرار' },

    { root: true, say: 'اجمع {words} كلمات بعد {root} ومشتقاتها', keywords: 'جذر' },
    { root: true, say: 'اجمع {words} كلمات قبل {root} ومشتقاتها', keywords: 'جذر' },
    { root: true, say: 'أريد أحد الجذرين {root} أو {root}', keywords: 'جذر' },
    {
        root: true, say: 'ابحث عن آية تجمع جذور {roots}', keywords: 'آيات جذر جذرين كلمتين معاً',
        build: severalRoots,
        also: ['ابحث عن آيات تجمع جذور {roots}', 'ابحث عن آية تجمع الجذرين {roots}', 'ابحث عن آيات تجمع الجذرين {roots}',
            'ابحث عن آية فيها جذر {roots}', 'ابحث عن آيات فيها جذر {roots}'],
    },
    { root: true, say: 'ابحث عن {text} واستبعد الآيات التي تحتوي جذر {root}', keywords: 'مشتقات' },
    { root: true, say: 'ابحث عن {text} ثم {root} ومشتقاتها بينهما من {gap} إلى {gap} كلمات', keywords: 'جذر' },

    { intent: 'reference', say: 'ابحث عن {text} في سورة {surah} آية {ayah}', build: (q) => [text(q[0])], keywords: 'السورة رقم' },
    { name: 'ayah_with_parts', say: 'الآية تحتوي على {text} و{text}', build: (q) => [text(q[0]), { ...SAME_AYAH }, text(q[1])], keywords: 'آية تشتمل تجمع كلمتين جزأين معاً', also: ['ابحث عن الآية تحتوي على {text} و{text}'] },
    { name: 'ayah_then_ayah', say: 'آية تشتمل على {text} تليها آية تشتمل على {text}', build: (q) => [text(q[0]), { ...ANYWHERE }, text(q[1])], keywords: 'فاصل آيتين متتاليتين التالية ثم', also: ['ابحث عن آية تشتمل على {text} تليها آية تشتمل على {text}'] },
    { intent: 'cross_ayah', say: 'ابحث عن {text} في آخر الآية ثم {text} في الآية التالية', build: (q) => [text(q[0]), { type: 'ayahBreak' }, text(q[1])], keywords: 'فاصل آيتين متتاليتين' },
    { intent: 'cross_ayah_reference', say: 'ابحث عن {text} في آخر الآية ثم {text} في الآية التالية، في سورة {surah} آية البداية {ayah}', build: (q) => [text(q[0]), { type: 'ayahBreak' }, text(q[1])] },
    { intent: 'cross_ayah_three', say: 'ابحث عن {text} ثم فاصل آية ثم {text} ثم فاصل آية ثم {text}', build: (q) => [text(q[0]), { type: 'ayahBreak' }, text(q[1]), { type: 'ayahBreak' }, text(q[2])], keywords: 'آيات متتالية ثلاث' },

    { intent: 'letters_exact', say: 'ابحث عن كلمة تبدأ بـ {end} ثم {letters} حروف مجهولة ثم تنتهي بـ {end}', build: (q, n) => [text(q[0], 'starts'), { type: 'letters', repetition: 'exact', count: n[0] }, text(q[1], 'ends')], keywords: 'وزن' },
    { intent: 'letters_range', say: 'ابحث عن كلمة تبدأ بـ {end} ثم من {letters} إلى {letters} حروف مجهولة وتنتهي بـ {end}', build: (q, n) => [text(q[0], 'starts'), { type: 'letters', repetition: 'range', minCount: n[0], maxCount: n[1] }, text(q[1], 'ends')] },
    { intent: 'letters_one', say: 'ابحث عن كلمة تبدأ بـ {end} ثم حرف واحد مجهول بالضبط وتنتهي بـ {end}', build: (q) => [text(q[0], 'starts'), { type: 'letters', repetition: 'one' }, text(q[1], 'ends')] },
    { intent: 'letters_many', say: 'ابحث عن كلمة تبدأ بـ {end} ثم حرف مجهول واحد أو أكثر وتنتهي بـ {end}', build: (q) => [text(q[0], 'starts'), { type: 'letters', repetition: 'oneOrMore' }, text(q[1], 'ends')] },
    { intent: 'letters_zero', say: 'ابحث عن كلمة تبدأ بـ {end} ثم حروف مجهولة اختيارية قد لا تظهر وتنتهي بـ {end}', build: (q) => [text(q[0], 'starts'), { type: 'letters', repetition: 'zeroOrMore' }, text(q[1], 'ends')] },
    { intent: 'mixed_text', say: 'ابحث عن {end} كجزء من كلمة ثم {word} كلمة كاملة', build: (q) => [text(q[0]), { ...text(q[1], 'whole'), join: 'space' }] },

    ...letterPhrases(),
    { intent: 'letter_optional', say: 'ابحث عن {end} ثم الحرف الاختياري {letter} ثم {end} متصلة', build: (q) => [text(q[0]), { type: 'letter', value: q[1], letterMode: 'specific', letterOptional: true }, text(q[2])] },
    ...symbolPhrases(),

    { intent: 'word_only', say: 'ابحث عن كلمة غير محددة واحدة', build: () => [{ type: 'word' }], also: ['ابحث عن أي كلمة', 'أي كلمة'] },
    { intent: 'words_only', say: 'ابحث عن كلمة مجهولة أو أكثر', build: () => [{ type: 'words' }] },
    { intent: 'letters_one_only', say: 'ابحث عن حرف واحد مجهول بالضبط', build: () => [{ type: 'letters', repetition: 'one' }] },
    { intent: 'letters_many_only', say: 'ابحث عن حرف مجهول واحد أو أكثر', build: () => [{ type: 'letters', repetition: 'oneOrMore' }] },
    { intent: 'letters_zero_only', say: 'ابحث عن حروف مجهولة اختيارية قد لا تظهر', build: () => [{ type: 'letters', repetition: 'zeroOrMore' }] },
    { intent: 'letters_exact_only', say: 'ابحث عن عدد محدد من الحروف المجهولة هو {letters}', build: (q, n) => [{ type: 'letters', repetition: 'exact', count: n[0] }] },
    { intent: 'letters_range_only', say: 'أريد مطابقة حروف غير محددة عددها من {letters} إلى {letters}', build: (q, n) => [{ type: 'letters', repetition: 'range', minCount: n[0], maxCount: n[1] }] },
    { intent: 'capture_only', say: 'أريد جمع كلمات في هذا الموضع بعدد {words}', build: (q, n) => [{ type: 'capture', count: n[0] }] },
    { intent: 'capture_after_text', say: 'أريد النص {text} ثم جزء جمع كلمات في هذا الموضع بعدد {words}', build: (q, n) => [text(q[0]), { type: 'capture', count: n[0] }] },
    { intent: 'capture_before_text', say: 'أريد جزء جمع كلمات في هذا الموضع بعدد {words} ثم النص {text}', build: (q, n) => [{ type: 'capture', count: n[0] }, text(q[0])] },
];

/** Phrases about one place in the ayah, which can be a part of a longer request too. */
const placePhrases = (intents) => PHRASES.filter((phrase) => intents.test(phrase.intent ?? phrase.name ?? ''))
    .map(({ say, build, keywords, later }) => ({
        say: say.replace(/^(?:ابحث عن|أريد المسافة بين عبارتين|أريد مطابقة|أريد) /, '').replace(/^اجمع /, 'جمع '), build, keywords, later,
    }));

/** What can join the part before it inside the same word, after «تتصل بها». */
const JOINED_PARTS = [
    { say: 'النص {text}', build: (q) => [text(q[0])], keywords: 'جزء حروف' },
    { say: 'نهاية الكلمة {end}', build: (q) => [text(q[0], 'ends')], keywords: 'تنتهي آخر' },
    { say: 'أحد هذه الخيارات: {choices}', build: (q, n, matchMode) => [{ type: 'alternatives', matchMode: matchMode ?? 'contains', choices: list(q) }], keywords: 'أو بدائل', also: ['أحد الخيارين {choices}'] },
    { say: 'حرف واحد مجهول بالضبط', build: () => [{ type: 'letters', repetition: 'one' }], keywords: 'حروف غير محددة' },
    { say: 'حرف مجهول واحد أو أكثر', build: () => [{ type: 'letters', repetition: 'oneOrMore' }], keywords: 'حروف غير محددة' },
    { say: 'حروف مجهولة اختيارية قد لا تظهر', build: () => [{ type: 'letters', repetition: 'zeroOrMore' }], keywords: 'حرف غير محددة' },
    { say: '{letters} حروف مجهولة', build: (q, n) => [{ type: 'letters', repetition: 'exact', count: n[0] }], keywords: 'حرف غير محددة عدد' },
    { say: 'من {letters} إلى {letters} حروف مجهولة', build: (q, n) => [{ type: 'letters', repetition: 'range', minCount: n[0], maxCount: n[1] }], keywords: 'حرف غير محددة عدد' },
    ...placePhrases(/^letter_(?:specific|any)$/),
    { say: '{text}', build: (q) => [text(q[0])], hidden: true },
];

/*
 * What can follow «تتبعها». Every part begins with a new word, right after the part before it.
 * hidden: understood and completed, but not offered by itself.
 */
const PARTS = [
    { say: 'كلمة {word}', build: (q) => [text(q[0], 'whole')], keywords: 'كاملة مستقلة لفظ', also: ['كلمة {word} كاملة'] },
    { say: 'كلمة من جذر {root}', build: (q) => [text(q[0], 'whole')], keywords: 'مشتقات أصل', also: ['كلمات من جذر {root}', 'جذر {root}'] },
    { say: 'كلمة من جذر {root} بصيغة {lemmas}', build: chosenLemmas, keywords: 'صيغ تشكيل' },
    { say: 'كلمة متقاربة مع {near}', build: related, keywords: 'قريبة المعنى مترادفة', also: ['كلمات متقاربة مع {near}', 'كلمة قريبة من {near}'] },
    { say: 'عبارة {phrase}', build: (q) => [text(q[0], 'phrase')], keywords: 'جملة', also: ['العبارة {phrase}'] },
    { say: 'كلمة غير محددة', build: () => [{ type: 'word' }], keywords: 'مجهولة أي', also: ['أي كلمة'] },
    { say: 'كلمة غير محددة أو أكثر', build: () => [{ type: 'words' }], keywords: 'مجهولة كلمات' },
    { say: 'كلمة فيها {text}', build: (q) => [anyLetters(), text(q[0])], keywords: 'تحتوي جزء نص' },
    { say: 'كلمة تبدأ بـ {start}', build: (q) => [text(q[0], 'starts')], keywords: 'بداية أول' },
    { say: 'كلمة تنتهي بـ {end}', build: (q) => [anyLetters(), text(q[0], 'ends')], keywords: 'نهاية آخر' },
    { say: 'أحد هذه الخيارات: {choices}', build: (q, n, matchMode) => [{ type: 'alternatives', matchMode, choices: list(q) }], keywords: 'أو بدائل', also: ['أحد الخيارين {choices}'] },
    { say: 'فاصل آية ثم {text}', build: (q) => [{ type: 'ayahBreak' }, wholeText(q[0])], keywords: 'الآية التالية' },
    { say: '{words} كلمات تُجمع', build: (q, n) => [{ type: 'capture', count: n[0] }], keywords: 'اجمع جمع تكرار' },
    ...placePhrases(/^(?:context|between)_/),
    ...placePhrases(/^symbol_/),
    ...JOINED_PARTS.filter((part) => /حرو?ف/.test(part.say)).map((part) => ({ ...part })),
    { say: '{text}', build: (q) => [wholeText(q[0])], hidden: true },
];

/** What an ayah can have, after «آية تشتمل على» and «تليها آية تشتمل على». A text may be a part of a word here. */
const AYAH_PARTS = [
    { say: 'النص {text}', build: (q) => [text(q[0])], keywords: 'جزء كلمة' },
    ...PARTS.filter((part) => !part.hidden && !part.say.startsWith('فاصل آية')).map((part) => ({ ...part })),
    { say: '{text}', build: (q) => [text(q[0])], hidden: true },
];

/** Conditions with texts of their own, after any request. */
const CLAUSES = [
    ...[['verse', 'الآيات التي تحتوي الكلمة', 'الآيات التي تحتوي', 'الآيات التي تحتوي جذر'],
        ['word', 'الكلمات المطابقة التي تحتوي', 'الكلمات المطابقة التي فيها', 'الكلمات المطابقة التي من جذر']].flatMap(([scope, say, also, root]) => [
        { say: 'واستبعد ' + say + ' {excluded}', build: (q, n, matchMode) => [{ type: 'exclude', scope, matchMode, choices: list(q) }], keywords: 'شرط استبعاد بدون دون استثناء حذف ليس', also: ['واستبعد ' + also + ' {excluded}'] },
        { say: 'واستبعد ' + root + ' {root}', build: (q) => [{ type: 'exclude', scope, matchMode: 'whole', choices: list(q) }], keywords: 'شرط استبعاد بدون دون استثناء حذف مشتقات' },
    ]),
    { say: 'واشترط أن تجمع الآية جذور {roots}', build: severalRoots, keywords: 'آية جذرين كلمتين معاً شرط' },
];

const ANYWHERE = { type: 'ayahBreak', ayahMode: 'anywhere' };
const SAME_AYAH = { type: 'sameAyah' };

function anyLetters() {
    return { type: 'letters', repetition: 'zeroOrMore' };
}

/** chooseRoots() finds the related words. */
function related(q) {
    return [{ type: 'related', value: q[0].trim() }];
}

function severalRoots(q) {
    return [{ type: 'allRoots', roots: q.map((value) => QuranSearchBlocks.rootEntry({ value: joinRootLetters(value) })) }];
}

/** A root part with some of the words of the root; chooseRoots() finds them. */
function chosenLemmas(q) {
    return [{ ...text(joinRootLetters(q[0]), 'whole'), lemmas: q.slice(1) }];
}

function wholeText(value) {
    return text(value, /\s/.test(value.trim()) ? 'phrase' : 'whole');
}

/** A letter with every harakah, shadda and «optional»; the longer ones are offered once the shorter one is typed. */
function letterPhrases() {
    const phrases = [];
    for (const specific of [true, false])
        for (const [name, mark] of [['', ''], ...MARKS])
            for (const shadda of [false, true])
                for (const letterOptional of specific ? [false, true] : [false]) {
                    if (!specific && !name && !shadda) continue; // any letter at all matches everything
                    const features = [name ? 'مع ' + name : shadda || letterOptional ? 'بأي حركة' : '', shadda ? 'ومع شدة' : '', letterOptional ? 'والحرف اختياري' : ''];
                    phrases.push({
                        intent: specific ? 'letter_specific' : 'letter_any',
                        say: [specific ? 'ابحث عن الحرف {letter}' : 'أريد مطابقة أي حرف من الحروف', ...features].filter(Boolean).join(' '),
                        build: (q) => [{ type: 'letter', value: specific ? q[0] : '', letterMode: specific ? 'specific' : 'any', mark, shadda, letterOptional }],
                        keywords: 'حركة وحركته تشكيل حرف',
                        later: shadda || letterOptional,
                    });
                }
    return phrases;
}

function symbolPhrases() {
    const { symbols } = QuranSearchBlocks;
    const near = (symbolMode, word) => symbols.map(({ value: symbol, label }) => ({
        intent: 'symbol_' + symbolMode,
        say: 'اجمع {words} كلمات ' + word + ' ' + label,
        build: (q, n) => [{ type: 'symbol', symbol, symbolMode, count: n[0] }],
        keywords: 'علامة وقف',
    }));
    return [
        ...symbols.map(({ value: symbol, label }) => ({
            intent: 'symbol_only',
            say: 'ابحث عن ' + label,
            build: () => [{ type: 'symbol', symbol, symbolMode: 'only' }],
            keywords: 'علامة قرآنية وقف',
            also: ['ابحث عن العلامة القرآنية ' + symbol],
        })),
        ...near('after', 'بعد'),
        ...near('before', 'قبل'),
    ];
}

const NUMBERS = {
    words: { min: 1, max: 20, sample: [3], message: 'اختر عدداً من ١ إلى ٢٠ كلمة.' },
    gap: { min: 0, max: 50, sample: [2], range: [1, 3], message: 'اختر عدداً من ٠ إلى ٥٠ كلمة فاصلة.' },
    letters: { min: 1, max: 50, sample: [2], range: [2, 4], message: 'اختر عدداً من ١ إلى ٥٠ حرفاً.' },
    surah: { min: 1, max: 114, sample: [2], message: 'رقم السورة من ١ إلى ١١٤.' },
    ayah: { min: 1, max: 286, sample: [255], message: 'رقم الآية غير صالح.' },
};
const SAMPLE_TEXTS = { letter: 'ن', phrase: 'رب العالمين' };
const MANY = { lemmas: [1, 10], choices: [2, 10], excluded: [1, 10], roots: [QuranSearchBlocks.minRoots, QuranSearchBlocks.maxRoots] };
const isRootSlot = (kind) => kind === 'root' || kind === 'roots';
/** Whether a condition can say how the listed texts match; roots always match whole words. */
const hasListModes = (phrase) => ['choices', 'excluded'].includes(phrase.quotes.at(-1));
const QUOTE_PAIRS = { '«': '»', '"': '"', '“': '”' };
const HARAKAT = /[\u064B-\u065F\u0670]/g;
const PUNCTUATION = /[،؛,:.!؟?]/g;

const fold = (value) =>
    value.replace(HARAKAT, '').replace(/ـ/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const arabicDigits = (value) => String(value).replace(/[0-9]/g, (digit) => String.fromCharCode(0x660 + Number(digit)));
const foldedSettings = SETTINGS.map(([key, label]) => [key, fold(label)]);
const foldedLimits = LIMITS.map(([key, label]) => [key, fold(label)]);
const foldedModes = LIST_MODES.map(([key, label]) => [key, fold(label)]);

/** The wording without its texts and numbers: «اجمع # كلمات بعد «»». A list of texts, or of roots, is «+». */
function frameOf(folded) {
    return folded.replace(PUNCTUATION, ' ').replace(/«»/g, ' «» ').replace(/[0-9]+/g, '#')
        .replace(/# (?:كلمه)(?= |$)/g, '# كلمات').replace(/# (?:حرف|حرفا)(?= |$)/g, '# حروف')
        .replace(/\s+/g, ' ').trim().replace(/«»(?: او «»)+/g, '«+»')
        .replace(/(جذر|جذور|الجذرين) «»(?: و ?(?:جذر )?«»)+/g, '$1 «+»');
}

/** Quoted texts, numbers, conditions and the frame of a request; null when it cannot be split. */
function readFrame(request) {
    const quotes = [];
    let around = '';
    for (let i = 0; i < request.length; i++) {
        const close = QUOTE_PAIRS[request[i]];
        if (!close) {
            if (/[»”#]/.test(request[i])) return null;
            around += request[i];
            continue;
        }
        const end = request.indexOf(close, i + 1);
        if (end < 0) return null;
        const value = request.slice(i + 1, end);
        if (/[«»“”"]/.test(value)) return null;
        quotes.push(value);
        around += ' «» ';
        i = end;
    }
    let folded = fold(toLatin(around)).replace(/\s+/g, ' ');
    const settings = { searchFromBeginning: false, searchOnEnd: false, removeLastHarakah: false };
    for (const [key, label] of foldedSettings)
        folded = folded.replaceAll(label, () => {
            settings[key] = true;
            return ' ';
        });
    const limits = foldedLimits.filter(([, label]) => folded.includes(label));
    if (limits.length > 1) return null;
    for (const [key, label] of limits) {
        folded = folded.replaceAll(label, ' ');
        settings.wordMatch = key;
    }
    const modes = foldedModes.filter(([, label]) => folded.includes(label));
    if (modes.length > 1) return null;
    for (const [, label] of modes) folded = folded.replaceAll(label, ' ');
    return {
        quotes,
        settings,
        listMode: modes[0]?.[0] ?? null,
        numbers: (folded.match(/[0-9]+/g) || []).map(Number),
        words: folded.replace(PUNCTUATION, ' ').split(/\s+/).filter(Boolean),
        frame: frameOf(folded),
    };
}

/** Prepare phrases for matching and completion. plan() understands one request, or one part, by itself. */
function grammarOf(phrases, plan) {
    const frames = new Map();
    for (const [order, phrase] of phrases.entries()) addPhrase(frames, phrase, order);
    return { phrases, frames, plan };
}

function addPhrase(frames, phrase, order) {
    phrase.order = order;
    phrase.quotes = [...phrase.say.matchAll(/\{(text|word|phrase|start|end|letter|near|root|roots|lemmas|choices|excluded)\}/g)].map((slot) => slot[1]);
    phrase.numbers = [...phrase.say.matchAll(/\{(words|gap|letters|surah|ayah)\}/g)].map((slot) => slot[1]);
    phrase.frames = [phrase.say, ...(phrase.also || [])].flatMap((say) => {
        const several = say.replace(/\{(?:choices|excluded|lemmas)\}/, '«» او «»').replace('{roots}', '«» و «»');
        const wordings = /\{(?:excluded|lemmas)\}/.test(say) ? [say, several] : [several];
        return wordings.map((wording) => frameOf(fold(wording
            .replace(/\{(?:words|gap|letters|surah|ayah)\}/g, '0').replace(/\{\w+\}/g, '«»'))));
    });
    phrase.vocabulary = [...new Set((phrase.frames[0] + ' ' + frameOf(fold(phrase.keywords || ''))).split(' '))]
        .filter((word) => /[ء-ي]/.test(word));
    for (const frame of phrase.frames) {
        if (frames.has(frame)) throw new Error('Two phrases share one wording: ' + phrase.say);
        frames.set(frame, phrase);
    }
}

const REQUESTS = grammarOf(PHRASES, planSingle);
const NEXT_PARTS = grammarOf(PARTS, (request) => planPart(request, NEXT_PARTS));
const AYAH = grammarOf(AYAH_PARTS, (request) => planPart(request, AYAH));
const JOINED = grammarOf(JOINED_PARTS, (request) => planPart(request, JOINED));
const CONDITIONS = grammarOf(CLAUSES, (request) => planPart(request, CONDITIONS));

const slotOf = (phrase, index) => phrase.quotes[Math.min(index, phrase.quotes.length - 1)];

const known = new Map();
/** Whether the search finds this text anywhere in the Quran. */
function isInQuran(value, matchMode = 'contains') {
    const key = matchMode + ' ' + value;
    if (known.size > 500) known.clear();
    if (!known.has(key)) known.set(key, occurs(Object.assign(QuranSearchBlocks.create('text', value), { matchMode })));
    return known.get(key);
}

/** Why a quoted text does not fit its place, or ''. */
function textProblem(kind, value) {
    if (!value.trim()) return 'اكتب النص المطلوب بين «علامتي التنصيص».';
    if (kind === 'lemmas') return '';
    if (QuranSearchBlocks.compile([QuranSearchBlocks.create('text', value)]).error) return 'اكتب نصاً عربياً فقط بين «علامتي التنصيص».';
    const words = value.trim().split(/\s+/).length;
    if (kind === 'letter' && !QuranSearchBlocks.alphabet.includes(value)) return 'اكتب حرفاً واحداً بين «علامتي التنصيص».';
    if (['word', 'near', 'start', 'end'].includes(kind) && words > 1) return 'اكتب كلمة واحدة فقط بين «علامتي التنصيص».';
    if (kind === 'roots' && words > 1 && joinRootLetters(value) === value) return 'اكتب كلمة واحدة فقط بين كل «علامتي تنصيص».';
    if (kind === 'phrase' && words < 2) return 'اكتب كلمتين على الأقل، أو اختر البحث عن كلمة كاملة.';
    return '';
}

function problemOf(phrase, { quotes, numbers, listMode }) {
    const many = MANY[phrase.quotes.at(-1)];
    if (many) {
        const count = quotes.length - phrase.quotes.length + 1;
        if (count < many[0] || count > many[1]) return 'اكتب من ' + arabicDigits(many[0]) + ' إلى ١٠ ' + (phrase.quotes.at(-1) === 'roots' ? 'كلمات.' : 'خيارات.');
    }
    if (listMode && !hasListModes(phrase)) return 'طريقة مطابقة الخيارات تصلح لقوائم الخيارات والاستبعاد فقط.';
    for (const [index, value] of quotes.entries()) {
        const problem = textProblem(slotOf(phrase, index), value);
        if (problem) return problem;
    }
    for (const [index, kind] of phrase.numbers.entries()) {
        const { min, max, message } = NUMBERS[kind];
        if (numbers[index] < min || numbers[index] > max) return message;
        if (kind === 'ayah') {
            const surah = all_suwar[numbers[index - 1] - 1];
            if (numbers[index] > surah['number of ayat'])
                return 'آيات سورة ' + surah.title.replace(HARAKAT, '') + ' ' + arabicDigits(surah['number of ayat']) + ' فقط.';
        } else if (index && kind === phrase.numbers[index - 1] && numbers[index] < numbers[index - 1])
            return 'اكتب العدد الأصغر أولاً ثم الأكبر.';
    }
    return '';
}

function match(request, grammar = REQUESTS) {
    if (request.length > 640) return null;
    const parsed = readFrame(request);
    const phrase = parsed && grammar.frames.get(parsed.frame);
    return phrase ? { ...parsed, phrase } : null;
}

const completeBlocks = (blocks) => blocks.map((block) => Object.assign(QuranSearchBlocks.create(block.type), block));

function proposalOf({ phrase, quotes, numbers, settings, listMode }) {
    const blocks = completeBlocks(phrase.build(quotes, numbers, listMode || 'whole'));
    const at = phrase.numbers.indexOf('surah');
    return {
        status: 'suggestion',
        blocks,
        reference: at < 0 ? { surah: null, ayah: null } : { surah: numbers[at], ayah: numbers[at + 1] },
        settings,
    };
}

function repeatedRoot(quotes) {
    const words = quotes.map(QuranRoots.normalizeWord);
    return new Set(words).size < words.length ? 'اكتب كلمات من جذور مختلفة.' : '';
}

/** The plan of some words of one root. */
function planLemmas(typed) {
    const root = joinRootLetters(typed.quotes[0]);
    const problem = problemOf(typed.phrase, typed) || textProblem('word', root);
    if (problem) return { phrase: typed.phrase, problem, proposal: null, reading: null };
    return {
        phrase: typed.phrase,
        problem: '',
        proposal: proposalOf(typed),
        reading: { text: '', quotes: [root], roots: [true], literal: false, simple: false, unclear: false },
    };
}

/** The plan of a phrase that is about roots only. chooseRoots() finds the root of each word. */
function planRoots(typed) {
    const quotes = typed.quotes.map(joinRootLetters);
    const problem = repeatedRoot(quotes);
    if (problem) return { phrase: typed.phrase, problem, proposal: null, reading: null };
    return {
        phrase: typed.phrase,
        problem: '',
        proposal: proposalOf(typed),
        reading: { text: '', quotes, roots: quotes.map(() => true), literal: false, simple: false, unclear: false },
    };
}

function planRelated(typed) {
    return {
        phrase: typed.phrase,
        problem: '',
        proposal: proposalOf(typed),
        reading: { text: '', quotes: typed.quotes, roots: [false], literal: false, simple: false, unclear: false },
    };
}

const NEXT = 'تتبعها';
const JOIN = 'تتصل بها';
const AYAH_HEAD = 'آية تشتمل على';
const NEXT_AYAH = 'تليها ' + AYAH_HEAD;
/** Between the parts of one ayah, after «آية تشتمل على». */
const AND = 'و';
const word = (source) => '(?<![\\u0621-\\u0652\\u0670])' + source + '(?![\\u0621-\\u0652\\u0670])';
const AYAH_WITH = '(?:ال)?[آا]ي[ةه]\\s+(?:(?:تشتمل|تحتوي)(?:\\s+عل[ىي])?|تضم)(?![\\u0621-\\u0652\\u0670])';
/** «آية تشتمل على» at the beginning of a request. */
const HEAD = new RegExp('^\\s*(?:[اأإ]?بحث\\s+عن\\s+)?' + AYAH_WITH, 'u');
/** «في الآية الأخيرة» or «في آخر آية»; «في آخر الآية» is the end of any ayah. */
const LAST_AYAH = 'في\\s+(?:ال[آا]ي[ةه]\\s+ال[أا]خير[ةه]|[آا]خر\\s+[آا]ي[ةه])';
/** What begins another part or condition of a request: «تتبعها», «تتصل بها», «تليها آية تشتمل على», a clause, or a place in the Quran. */
const BOUNDARIES = new RegExp(
    '(?<next>' + word('و?[تي]تبعه(?:ا|ما)?') + ')|(?<join>' + word('و?[تي]تصل به(?:ا|ما)?') + ')' +
    '|(?<ayah>' + word('و?[تي]ليها\\s+' + AYAH_WITH) + ')' +
    '|(?<clause>' + word('و(?:استبعد|اشترط)') + ')' +
    '|(?<place>' + word(LAST_AYAH + '(?:\\s+(?:من|في)\\s+(?:كل\\s+سور[ةه]|كل\\s+السور|السور[ةه]))?') +
    '|' + word('(?:في|من)\\s+(?:سورة|سوره|السورة)') + '|' + word('في\\s+ال[آا]ية') + '(?=\\s+(?:رقم\\s+)?\\p{Nd}))' +
    '|(?<and>(?<![\\u0621-\\u0652\\u0670])و(?=\\s*(?:$|[\\u0001\\u0621-\\u064A\\p{Nd}])))', 'gu',
);

const LINKS = ['next', 'join', 'ayah', 'and'];
const PART_STARTS = [...new Set(AYAH_PARTS.flatMap(({ say, also = [] }) => [say, ...also]).map((say) => fold(say.split(' ')[0])))]
    .filter((start) => /^[ء-ي]/.test(start));

/** Whether «و» begins another part of the ayah: a quoted text, «وكلمة …», or the beginning of such words. */
function beginsPart(before, rest) {
    // «حرف واحد», «حرف مجهول واحد» and «كلمة واحدة».
    if (/(?:حرف|كلم[ةه]|مجهول[ةه]?)\s*$/.test(before) && 'احده'.startsWith(fold(/^\s*([\u0621-\u0652]*)/.exec(rest)[1])) && !/^\s*[\u0001\p{Nd}]/u.test(rest)) return false;
    if (/^\s*\p{Nd}/u.test(rest)) return true;
    // «و «…» بأي ترتيب وبينهما …» is one part about two texts.
    if (/^\s*\u0001/.test(rest)) return !/^\s*\u0001+\s*ب/.test(rest);
    const [, typed, after] = /^\s*([\u0621-\u0652]*)([^]*)$/.exec(rest);
    if (/^\s+اختياري/.test(after)) return false;
    return after ? PART_STARTS.includes(fold(typed)) : PART_STARTS.some((start) => start.startsWith(fold(typed)));
}

/** The request with every quoted text blanked out, so that only its wording is read. */
function wordingOf(request) {
    let wording = '';
    for (let i = 0; i < request.length; i++) {
        const close = QUOTE_PAIRS[request[i]];
        if (!close) {
            wording += request[i];
            continue;
        }
        let end = request.indexOf(close, i + 1);
        // An unclosed text ends at the next one, like in quoteAt().
        const next = request.indexOf('«', i + 1);
        if (end < 0 || (close === '»' && next >= 0 && next < end)) end = (next < 0 ? request.length : next) - 1;
        wording += '\u0001'.repeat(end - i + 1);
        i = end;
    }
    return wording;
}

/** The parts and conditions of a request: [{kind, start, end}]. A clause includes the word that begins it. */
function splitRequest(request, kinds) {
    const wording = wordingOf(request);
    const head = kinds.includes('ayah') && HEAD.exec(wording);
    const parts = [{ kind: head ? 'head' : 'first', start: head ? head[0].length : 0, end: request.length }];
    let inAyah = HEAD.test(wording);
    for (const found of wording.matchAll(BOUNDARIES)) {
        const kind = ['next', 'join', 'ayah', 'and', 'clause', 'place'].find((name) => found.groups[name]);
        if (kind === 'and' && !(inAyah && beginsPart(wording.slice(0, found.index), wording.slice(found.index + 1)))) continue;
        inAyah = kind === 'ayah' || (inAyah && !CLAUSE_KINDS.includes(kind));
        // «تتبعها الرادفة» are words of the Quran; nothing comes before them here.
        if (!kinds.includes(kind) || !request.slice(parts.at(-1).start, found.index).trim()) continue;
        parts.at(-1).end = found.index;
        const start = LINKS.includes(kind) ? found.index + found[0].length : found.index;
        parts.push({ kind, start, end: request.length, link: found[0] });
    }
    return parts;
}
const CLAUSE_KINDS = ['clause', 'place'];
const splitParts = (request) => splitRequest(request, LINKS);

const FIND = /^(?:ابحث|أبحث|إبحث|بحث)\s+عن\s+(?:(?:ال)?(?:كلمة|كلمه|نص|لفظ|عبارة)\s+)?/;

/** A text to search for that was typed without quotation marks: {value, settings}; null for any other wording. */
function plainText(request) {
    const parsed = readFrame(request);
    if (!parsed || parsed.quotes.length || parsed.numbers.length || parsed.listMode || request.length > 640) return null;
    const typed = [...SETTINGS, ...LIMITS].reduce((rest, [, label]) => rest.replaceAll(label, ' '), request)
        .replace(PUNCTUATION, ' ').replace(/\s+/g, ' ').trim();
    const texts = [typed, typed.replace(FIND, '')].filter((value) => value && !textProblem('text', value));
    const value = texts.find((candidate) => isInQuran(candidate)) ??
        // One word that the Quran does not have may still have a root there, unless it begins a phrase.
        texts.slice(-1).find((candidate) => !/\s/.test(candidate) && !FILLER.has(fold(candidate)) &&
            !PHRASES.some((phrase) => phrase.vocabulary.some((word) => word.startsWith(fold(candidate)))));
    return value ? { value, settings: parsed.settings } : null;
}

function planText(typed, block) {
    return {
        phrase: null,
        problem: '',
        proposal: { status: 'suggestion', blocks: completeBlocks([block]), reference: { surah: null, ayah: null }, settings: typed.settings },
        reading: { text: '', quotes: [typed.value], roots: [false], literal: false, simple: false, unclear: false },
    };
}

/** Whole words when the Quran has them so, because a next part begins after a whole word. */
function wholeWhenFound(value) {
    const block = wholeText(value);
    return isInQuran(value, block.matchMode) ? block : text(value);
}

/** The plan of one part after «تتبعها» or «تتصل بها», or of one clause. */
function planPart(request, grammar) {
    const latin = toLatin(request);
    let typed = match(latin, grammar);
    let widened = null;
    if (!typed) {
        // «كلمة «غفور» ومشتقاتها» is that part with the words of the root.
        const reading = readRequest(latin);
        if (reading.roots.includes(true) && !reading.unclear) {
            typed = match(reading.text, grammar);
            widened = reading.roots;
        }
    }
    if (!typed) {
        const plain = grammar === CONDITIONS ? null : plainText(latin);
        const block = plain && ([JOINED, AYAH].includes(grammar) ? text(plain.value) : wholeText(plain.value));
        return block && isInQuran(plain.value, block.matchMode) ? planText(plain, block) : null;
    }
    if (typed.phrase.quotes.includes('lemmas')) return planLemmas(typed);
    // Inside a word there are no whole words.
    if (grammar === JOINED && hasListModes(typed.phrase)) typed.listMode ??= 'contains';
    const isRoot = isRootSlot(typed.phrase.quotes[0]);
    if (isRoot) typed.quotes = typed.quotes.map(joinRootLetters);
    const problem = problemOf(typed.phrase, typed) || (isRoot ? textProblem('word', typed.quotes[0]) || repeatedRoot(typed.quotes) : '');
    if (problem) return { phrase: typed.phrase, problem, proposal: null, reading: null };
    return {
        phrase: typed.phrase,
        problem: '',
        proposal: proposalOf(typed),
        reading: { text: '', quotes: typed.quotes, roots: widened ?? typed.quotes.map(() => isRoot), literal: false, simple: false, unclear: false },
    };
}

const canEndInside = (block) => ['text', 'alternatives'].includes(block.type) && ['contains', 'starts'].includes(block.matchMode);

/** Quoted texts in the order of the fields that chooseRoots() reads; a letter part without a text has one too. */
function readingOf({ proposal, reading }) {
    const unnamed = proposal.blocks.every((block) => block.type === 'letter' && !block.value);
    return unnamed ? { ...reading, quotes: [''], roots: [false] } : reading;
}

/** «رحمة وعذاب» without quotation marks: two texts, when the Quran has both but not that phrase. */
function separateTexts(request, parts) {
    return parts.flatMap((part) => {
        const typed = request.slice(part.start, part.end);
        if (!['head', 'ayah', 'and'].includes(part.kind) || /[«"“]/.test(typed) || planPart(typed, AYAH)) return [part];
        const pieces = [];
        let { start } = part;
        for (const space of [...typed.matchAll(/\s+و\s*(?=\S)/g), null]) {
            const end = space ? part.start + space.index : part.end;
            pieces.push({ ...part, kind: pieces.length ? 'and' : part.kind, start, end });
            if (space) start = end + space[0].length;
        }
        return pieces.every((piece) => planPart(request.slice(piece.start, piece.end), AYAH)?.proposal) ? pieces : [part];
    });
}

/** «كلمة» without quotation marks and with nothing after it. */
const isBareWord = (typed) => /^(?:ا?بحث عن )?كلمه$/.test(readFrame(typed)?.frame ?? '');

/**
 * «كلمة تتبعها …» and «… تتبعها كلمة» mean any word there, like «أي كلمة».
 * Without a word before or after it, «كلمة» is still that word of the Quran.
 */
function planBareWord(request, parts, at) {
    const { kind, start, end } = parts[at];
    const typed = request.slice(start, end);
    if (kind === 'join' || (kind !== 'next' && parts[at + 1]?.kind !== 'next') || !isBareWord(typed)) return null;
    const phrase = PHRASES.find(({ intent }) => intent === 'word_only');
    return {
        phrase,
        problem: '',
        proposal: proposalOf({ ...readFrame(typed), phrase }),
        reading: { text: '', quotes: [], roots: [], literal: false, simple: false, unclear: false },
    };
}

function planParts(request, split) {
    const parts = separateTexts(request, split);
    const typed = request.slice(parts[0].start, parts[0].end);
    const isAyah = parts[0].kind === 'head';
    if (isAyah && !typed.trim()) return null;
    const anyWord = planBareWord(request, parts, 0);
    let head = anyWord ?? (isAyah ? planPart(typed, AYAH) : planSingle(typed));
    const plain = !isAyah && !anyWord && head && !planPhrase(typed) && plainText(typed);
    if (plain && parts[1].kind === 'next') head = planText(plain, wholeWhenFound(plain.value));
    if (!head?.proposal) return head;
    const wrong = (problem) => ({ phrase: head.phrase, problem, proposal: null, reading: null });
    const blocks = [...head.proposal.blocks];
    if (isAyah) blocks[0] = { ...blocks[0], join: 'space' };
    const first = readingOf(head);
    const reading = { ...first, quotes: [...first.quotes], roots: [...first.roots] };
    const settings = { ...head.proposal.settings };
    for (const [at, { kind, start, end }] of parts.entries()) {
        if (!at) continue;
        const last = blocks.filter((block) => !QuranSearchBlocks.isCondition(block)).at(-1);
        if (!last) return wrong('هذا شرط على الآية كلها، فلا يتبعه جزء آخر.');
        const isJoined = kind === 'join';
        if (!request.slice(start, end).trim()) return wrong('اختر الجزء التالي من الاقتراحات، أو احذف «' + { next: NEXT, join: JOIN, ayah: NEXT_AYAH, and: AND }[kind] + '».');
        const part = planBareWord(request, parts, at) ?? planPart(request.slice(start, end), GRAMMARS[kind]);
        if (!part) return null;
        if (part.problem) return wrong(part.problem);
        const [begin, ...others] = part.proposal.blocks;
        if (isJoined) {
            if (!['text', 'alternatives', 'letter', 'letters'].includes(last.type) || QuranSearchBlocks.separates(last, begin))
                return wrong('«' + JOIN + '» تضيف جزءاً داخل الكلمة نفسها، فلا تأتي بعد كلمة كاملة.');
            blocks.push({ ...begin, join: 'attached' });
        } else if (kind === 'ayah' || kind === 'and') {
            blocks.push(...completeBlocks([kind === 'and' ? SAME_AYAH : ANYWHERE]), { ...begin, join: 'space' });
        } else {
            // The rest of a word that was given in part. A word that will be widened to its root is whole.
            const isPart = last.type === 'letter' || (canEndInside(last) && !reading.roots.at(-1) && isInQuran(reading.quotes.at(-1), last.matchMode));
            if (isPart) blocks.push(...completeBlocks([anyLetters()]));
            blocks.push({ ...begin, join: 'space' });
        }
        blocks.push(...others);
        const { quotes, roots } = readingOf(part);
        reading.quotes.push(...quotes);
        reading.roots.push(...roots);
        if (!mergeSettings(settings, part.proposal.settings)) return wrong('اختر حداً واحداً للبحث كله.');
    }
    return finish({ ...head, proposal: { ...head.proposal, blocks, settings }, reading });
}

/** Add the settings typed in another part; false when both limit the whole search in different ways. */
function mergeSettings(settings, more) {
    if (settings.wordMatch && more.wordMatch) return false;
    for (const [key] of SETTINGS) settings[key] ||= more[key];
    if (more.wordMatch) settings.wordMatch = more.wordMatch;
    return true;
}

/** Roots and related words are only found later, so a plan is checked with a word in every place that waits for them. */
function finish(plan) {
    const { blocks } = plan.proposal;
    const wrong = (problem) => ({ phrase: plan.phrase, problem, proposal: null, reading: null });
    if (blocks.length > 30) return wrong('عدد الأجزاء كبير. احذف بعضها.');
    const { error } = QuranSearchBlocks.compile(blocks.filter((block) => block.type !== 'allRoots')
        .map((block) => (block.type === 'related' ? { ...block, type: 'text', matchMode: 'whole' } : block)));
    return error && blocks.some((block) => block.type !== 'allRoots') ? wrong(error) : plan;
}

/** «سورة البقرة», «سورة ٢ آية ٢٥٥», «الآية رقم ٥» or «الآية الأخيرة»: {surah, ayah, settings}, {problem}, or null. ayah: a number, or 'last'. */
function readPlace(typed) {
    const parsed = readFrame(typed);
    if (!parsed || parsed.quotes.length || parsed.listMode) return null;
    const { settings } = parsed;
    const rest = [...foldedSettings, ...foldedLimits].reduce((left, [, label]) => left.replaceAll(label, ' '), fold(toLatin(typed)))
        .replace(PUNCTUATION, ' ').replace(/\s+/g, ' ').trim();
    if (/^في (?:الايه الاخيره|اخر ايه)(?: (?:من|في) (?:كل سوره|كل السور|السوره))?$/.test(rest)) return { surah: null, ayah: 'last', settings };
    const ayahOnly = /^في الايه (?:رقم )?([0-9]+)$/.exec(rest);
    if (ayahOnly) {
        const ayah = Number(ayahOnly[1]);
        return ayah >= NUMBERS.ayah.min && ayah <= NUMBERS.ayah.max ? { surah: null, ayah, settings } : { problem: NUMBERS.ayah.message };
    }
    const found = /^(?:في|من) (?:ال)?سوره (?:رقم )?(.+?)(?: (?:في )?(?:ال)?ايه (?:البدايه )?(?:رقم )?([0-9]+)| ((?:ال)?ايه الاخيره|اخر ايه))?$/.exec(rest);
    if (!found) return null;
    const surah = /^[0-9]+$/.test(found[1]) ? Number(found[1]) : surahNamed(found[1])?.order;
    if (!surah) return null;
    if (surah < 1 || surah > all_suwar.length) return { problem: NUMBERS.surah.message };
    if (found[3]) return { surah, ayah: 'last', settings };
    const ayah = found[2] ? Number(found[2]) : null;
    const { title, ['number of ayat']: ayat } = all_suwar[surah - 1];
    if (ayah !== null && (ayah < 1 || ayah > ayat)) return { problem: 'آيات سورة ' + title.replace(HARAKAT, '') + ' ' + arabicDigits(ayat) + ' فقط.' };
    return { surah, ayah, settings };
}

const surahKey = (name) => QuranRoots.normalizeWord(name).replace(/\s+/g, '');
const surahNamed = (name) => all_suwar.find((surah) => surahKey(surah.title) === surahKey(name)) ??
    all_suwar.find((surah) => surahKey(surah.title).replace(/^ال/, '') === surahKey(name));

/** A request followed by conditions: clauses that exclude or require words, and a place in the Quran. */
function planConditions(request) {
    const [base, ...clauses] = splitRequest(request, CLAUSE_KINDS);
    if (!clauses.length) return null;
    const plan = planWhole(request.slice(base.start, base.end));
    if (!plan?.proposal) return plan;
    const wrong = (problem) => ({ phrase: plan.phrase, problem, proposal: null, reading: null });
    const first = readingOf(plan);
    const reading = { ...first, quotes: [...first.quotes], roots: [...first.roots] };
    const blocks = [...plan.proposal.blocks];
    const settings = { ...plan.proposal.settings };
    let { reference } = plan.proposal;
    for (const { kind, start, end } of clauses) {
        const typed = request.slice(start, end);
        const found = kind === 'place' ? readPlace(typed) : planPart(typed, CONDITIONS);
        if (!found) return null;
        if (found.problem) return wrong(found.problem);
        if (!mergeSettings(settings, found.settings ?? found.proposal.settings)) return wrong('اختر حداً واحداً للبحث كله.');
        if (kind === 'place') {
            // «في سورة البقرة» and «في الآية الأخيرة» are one place, in any order.
            const [surahOnly, lastOnly] = reference.ayah === 'last' ? [found, reference] : [reference, found];
            const isOnePlace = lastOnly.ayah === 'last' && lastOnly.surah === null && surahOnly.ayah === null;
            if (!isOnePlace && (reference.surah !== null || reference.ayah !== null)) return wrong('اختر موضعاً واحداً للبحث.');
            reference = { surah: found.surah ?? reference.surah, ayah: found.ayah ?? reference.ayah };
            continue;
        }
        blocks.push(...found.proposal.blocks);
        reading.quotes.push(...found.reading.quotes);
        reading.roots.push(...found.reading.roots);
        reading.literal = false;
    }
    if (blocks.filter((block) => block.type === 'allRoots').length > 1) return wrong('اجمع كل الجذور في شرط واحد.');
    return finish({ ...plan, proposal: { ...plan.proposal, blocks, settings, reference }, reading });
}

const isApart = (block) => QuranSearchBlocks.isAnywhereBreak(block) || QuranSearchBlocks.isSameAyah(block);

/** The search in words, without the parts that only fill the rest of a word. */
export function describeSearch({ blocks, reference, settings }) {
    const isRest = (block, at) => block.type === 'letters' && block.repetition === 'zeroOrMore' &&
        (block.join === 'space' || (blocks[at + 1] && blocks[at + 1].join === 'space'));
    const shown = blocks.filter((block, at) => !isRest(block, at));
    const inWord = ['text', 'alternatives', 'letter', 'letters'];
    const parts = shown.map((block, at) => {
        const previous = shown[at - 1];
        if (isApart(block)) return QuranSearchBlocks.isSameAyah(block) ? '، و' : '، ' + NEXT_AYAH + ' ';
        if (isApart(previous)) return QuranSearchBlocks.preview(block);
        const isJoined = previous && block.join !== 'space' && inWord.includes(previous.type) && inWord.includes(block.type) && !QuranSearchBlocks.separates(previous, block);
        const link = !at ? '' : QuranSearchBlocks.isCondition(block) ? '، مع شرط: ' : isJoined ? ' متصل به ' : '، ثم ';
        return link + QuranSearchBlocks.preview(block);
    });
    return [
        (blocks.some(isApart) ? AYAH_HEAD + ' ' : '') + parts.join(''),
        reference?.surah ? 'في سورة ' + all_suwar[reference.surah - 1].title.replace(HARAKAT, '') : '',
        reference?.ayah === 'last' ? (blocks.some((block) => block.type === 'ayahBreak') ? 'تنتهي بالآية الأخيرة من السورة' : 'في الآية الأخيرة من السورة')
            : reference?.ayah ? 'في الآية رقم ' + arabicDigits(reference.ayah) : '',
        ...SETTINGS.filter(([key]) => settings?.[key]).map(([, label]) => label),
        ...LIMITS.filter(([key]) => key === settings?.wordMatch).map(([, label]) => label),
    ].filter(Boolean).join('، ');
}

/**
 * The exact plan of a supported request, or null when only the model may understand it.
 * problem: what is still missing. proposal: the parts, before words are widened to the roots in reading.
 */
export function planRequest(request) {
    if (request.length > 640) return null;
    const latin = toLatin(request);
    return planWhole(latin) ?? planConditions(latin);
}

/** A request without conditions that follow it, except those of its phrase. */
function planWhole(request) {
    const parts = splitParts(request);
    return parts.length > 1 || parts[0].kind === 'head' ? planParts(request, parts) : planSingle(request);
}

function planSingle(request) {
    const latin = toLatin(request);
    const plan = planPhrase(latin);
    if (plan) return plan;
    const plain = plainText(latin);
    return plain && planText(plain, text(plain.value));
}

function planPhrase(latin) {
    const typed = match(latin);
    if (typed) {
        const problem = problemOf(typed.phrase, typed);
        if (problem) return { phrase: typed.phrase, problem, proposal: null, reading: null };
        if (typed.phrase.quotes.includes('lemmas')) return planLemmas(typed);
        if (typed.phrase.build && typed.phrase.root) return planRoots(typed);
        if (typed.phrase.quotes.includes('near')) return planRelated(typed);
    }
    const reading = readRequest(latin);
    if (reading.unclear) return null;
    // The request without its root wording; its meaning must come from this list too.
    const plain = reading.text === latin ? typed : match(reading.text);
    if (!plain || plain.phrase.root) return null;
    const problem = problemOf(plain.phrase, plain);
    if (problem) return typed ? { phrase: typed.phrase, problem, proposal: null, reading } : null;
    const proposal = proposalOf(plain);
    if (QuranSearchBlocks.compile(proposal.blocks).error) return null;
    return { phrase: (typed || plain).phrase, problem: '', proposal, reading };
}

/** Quoted texts of a planned request that the Quran does not have as typed. Roots and excluded texts are left out. */
export function absentTexts(plan) {
    return plan.proposal.blocks.flatMap((block) => {
        if (block.type === 'text') return [[block.value, block.matchMode]];
        if (block.type === 'context') return [[block.value, 'contains']];
        if (block.type === 'between') return [[block.value, 'contains'], [block.endValue, 'contains']];
        if (block.type === 'alternatives') return block.choices.map((choice) => [choice.value, block.matchMode]);
        return [];
    }).filter(([value, matchMode]) => !plan.reading.roots[plan.reading.quotes.indexOf(value)] &&
        !isInQuran(value, matchMode))
        .map(([value]) => value);
}

let corpus;
/** Every Quran word as people type it, without harakat, and the ayat as lists of such words. */
function quranWords() {
    if (corpus) return corpus;
    const words = new Map();
    const ayat = all_ayat.map((ayah) => QuranRoots.siteTokens(ayah.text).map((token) => {
        const bare = token.replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g, '');
        let entry = words.get(bare);
        if (!entry) words.set(bare, (entry = { bare, key: QuranRoots.normalizeWord(bare), count: 0 }));
        entry.count++;
        return entry;
    }));
    return (corpus = { ayat, words: [...words.values()].sort((a, b) => b.count - a.count) });
}

/** Quran words that begin like the last typed word, after the words before it. [{value, count}], most frequent first. */
function completeText(typed, limit) {
    const { ayat, words } = quranWords();
    const parts = typed.split(/\s+/).map(QuranRoots.normalizeWord);
    if (/\S/.test(typed) && !parts[0]) parts.shift();
    const last = parts.pop() || '';
    if (!parts.length) {
        if (!last) return [];
        const found = words.filter((word) => word.key.startsWith(last));
        // The word itself comes before longer ones.
        return [...found.filter((word) => word.key === last), ...found.filter((word) => word.key !== last)]
            .slice(0, limit).map(({ bare, count }) => ({ value: bare, count }));
    }
    const found = new Map();
    for (const ayah of ayat)
        for (let i = 0; i + parts.length < ayah.length; i++) {
            if (ayah[i].key !== parts[0] || !ayah[i + parts.length].key.startsWith(last)) continue;
            if (!parts.every((part, j) => ayah[i + j].key === part)) continue;
            const value = ayah.slice(i, i + parts.length + 1).map((word) => word.bare).join(' ');
            found.set(value, (found.get(value) || 0) + 1);
        }
    return [...found].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}

function completeRoot(typed, index, limit) {
    const letters = QuranRoots.normalizeWord(typed);
    const ids = index.roots.flatMap((root, id) => (QuranRoots.normalizeWord(root).startsWith(letters) ? [id] : []));
    const ofWord = letters.length > 2 ? index.candidates(letters).candidates.map((candidate) => candidate.rootId) : [];
    return [...new Set([...ofWord, ...ids.sort((a, b) => index.occurrenceCount(b) - index.occurrenceCount(a))])]
        // Two roots can share their plain letters; offer only the one that this spelling gives.
        .filter((id) => knownRoot(index.roots[id], index)?.rootId === id)
        .slice(0, limit)
        .map((id) => ({ value: index.roots[id], count: index.occurrenceCount(id) }));
}

/** The words of the first quoted root that were not chosen yet. */
function completeLemma(typed, [root = '', ...chosen], index) {
    const rootId = knownRoot(joinRootLetters(root), index)?.rootId;
    if (rootId === undefined) return [];
    const counts = new Map();
    for (const { lemma, count } of index.details(rootId).lemmas) counts.set(lemma, (counts.get(lemma) || 0) + count);
    const letters = QuranRoots.normalizeWord(typed);
    return [...counts].filter(([lemma]) => !chosen.includes(lemma) && QuranRoots.normalizeWord(lemma).startsWith(letters))
        .map(([value, count]) => ({ value, count }));
}

const times = (count) => (count === 1 ? 'مرة واحدة' : count === 2 ? 'مرتان' : arabicDigits(count) + (count % 100 > 2 && count % 100 < 11 ? ' مرات' : ' مرة'));

/** Where the cursor goes after a completion: the first text still missing, or the end. */
function caretFor(request) {
    const empty = /«\s*»/.exec(request);
    return empty ? empty.index + 1 : request.length;
}

/** The quoted text that holds the cursor: {start, end, closed, index}. */
function quoteAt(request, caret) {
    let index = 0;
    for (let i = 0; i < caret; i++) {
        const close = QUOTE_PAIRS[request[i]];
        if (!close) continue;
        let end = request.indexOf(close, i + 1);
        // An unclosed text must not swallow the opening mark of the next one.
        const next = request.indexOf('«', i + 1);
        if (close === '»' && next >= 0 && next < end) end = -1;
        const closed = end >= 0;
        if (!closed) end = close === '»' && next >= 0 ? next : request.length;
        if (caret <= end) return { start: i + 1, end, closed, index };
        index++;
        i = closed ? end : end - 1;
    }
    return null;
}

/** Whether a completed request will be understood; only texts may still be missing. */
function isUsable(request, { index, grammar }) {
    const plan = request.length <= 640 ? grammar.plan(request) : null;
    if (!plan) return false;
    const found = match(toLatin(request), grammar);
    if (plan.problem && (!/«\s*»/.test(request) || wrongPart(found))) return false;
    // Without the index the roots are checked when the request is sent.
    if (!index || !found?.phrase.quotes.some(isRootSlot)) return true;
    const several = [];
    return found.quotes.every((value, at) => {
        const kind = slotOf(found.phrase, at);
        if (!value.trim() || !isRootSlot(kind)) return true;
        if (kind === 'root') return value.trim().split(/\s+/).some((word) => knownRoot(word, index));
        const root = knownRoot(joinRootLetters(value), index)?.root;
        return root && !several.includes(root) && several.push(root);
    });
}

/** A problem in what is typed already. */
function wrongPart(found) {
    if (!found) return false;
    const filled = found.quotes.map((value, index) => (value.trim() ? value : SAMPLE_TEXTS[slotOf(found.phrase, index)] ?? 'رحمة'));
    return !!problemOf(found.phrase, { ...found, quotes: filled });
}

/** The first phrase that begins like this frame. */
function phraseFrom(start, { phrases }) {
    const single = (frame) => frame.replaceAll('«+»', '«»') + ' ';
    return start && phrases.find((phrase) => phrase.frames.some((frame) => single(frame).startsWith(single(start.frame))));
}

function suggestText(request, caret, quote, options) {
    const before = request.slice(0, quote.start - 1);
    const { grammar } = options;
    const phrase = match(toLatin(request), grammar)?.phrase ?? phraseFrom(readFrame(before + '«»'), grammar);
    if (!phrase && !options.free) return { items: [], needsRoots: false };
    const kind = phrase ? slotOf(phrase, quote.index) : 'text';
    const typed = request.slice(quote.start, caret);
    let found = [];
    if (kind === 'lemmas') {
        if (!options.index) return { items: [], needsRoots: true };
        found = completeLemma(typed, readFrame(before + '«»')?.quotes ?? [], options.index);
    } else if (isRootSlot(kind)) {
        if (!options.index) return { items: [], needsRoots: true };
        found = completeRoot(typed, options.index, options.limit);
    } else if (kind === 'near') {
        found = completeRelated(typed, options.limit).map((value) => ({ value }));
    } else if (kind === 'letter') {
        const letter = typed.trim();
        found = QuranSearchBlocks.alphabet.filter((value) => !letter || fold(value) === fold(letter)).map((value) => ({ value }));
    } else if (kind !== 'end' && !(['word', 'start'].includes(kind) && /\S\s/.test(typed))) {
        found = completeText(typed.trimStart(), options.limit);
    }
    const after = request.slice(quote.closed ? quote.end + 1 : quote.end);
    const items = found.map(({ value, count }) => {
        // A phrase needs a second word, so the cursor waits after the first one.
        const open = kind === 'phrase' && !/\s/.test(value);
        let filled = before + '«' + value + (open ? ' ' : '') + '»' + after;
        if (phrase && !match(toLatin(filled), grammar) && !after.trim()) filled = write(phrase, readFrame(filled));
        const next = open ? filled.indexOf('«' + value + ' »') : -1;
        return {
            kind: 'text',
            label: value,
            hint: count ? times(count) : '',
            text: filled,
            caret: next >= 0 ? next + value.length + 2 : caretFor(filled),
            open,
        };
    });
    return {
        items: items.filter((item) => item.open || !phrase || isUsable(item.text, options)).map(({ open, ...item }) => item),
        needsRoots: false,
    };
}

/** Surahs for the name or number after «سورة». */
function suggestSurah(request, caret, options) {
    const found = /(^|\s)(?:ال)?سور[ةه]\s+(?:رقم\s+)?([\u0621-\u064A\s]*|\p{Nd}*)$/u.exec(request.slice(0, caret));
    if (!found) return [];
    const typed = found[2];
    const name = surahKey(typed);
    const number = toLatin(typed);
    const surahs = all_suwar.filter((surah) => {
        if (/^[0-9]+$/.test(number)) return String(surah.order).startsWith(number);
        const title = surahKey(surah.title);
        return !name || title.startsWith(name) || title.replace(/^ال/, '').startsWith(name);
    });
    const before = request.slice(0, caret - typed.length);
    const after = request.slice(caret).replace(/^\p{Nd}+/u, '');
    return surahs.map((surah) => {
        const ayat = surah['number of ayat'];
        const title = surah.title.replace(HARAKAT, '');
        const filled = before + title + after.replace(/\p{Nd}+/u, (ayah) => (Number(toLatin(ayah)) > ayat ? '١' : ayah));
        return {
            kind: 'surah',
            label: title,
            hint: 'سورة ' + arabicDigits(surah.order) + '، آياتها ' + arabicDigits(ayat),
            text: filled,
            caret: after.trim() ? caretFor(filled) : filled.length,
        };
        // The name that is typed already needs no completion.
    }).filter((item) => item.text !== request && planRequest(item.text)?.proposal);
}

/** Words that only say «find»; they fit every phrase. */
const FILLER = new Set(fold('ابحث أبحث بحث عن أريد اعرض أظهر هات أعطني أوجد جد فتش دلني على لي في القرآن من فضلك و كل التي').split(' '));

function write(phrase, { quotes, numbers, settings, listMode }) {
    let quote = 0;
    let number = 0;
    const conditions = [
        ...LIST_MODES.filter(([key]) => key === listMode),
        ...SETTINGS.filter(([key]) => settings[key]),
        ...LIMITS.filter(([key]) => key === settings.wordMatch),
    ].map(([, label]) => '، ' + label);
    return phrase.say.replace(/\{(\w+)\}/g, (_, kind) => {
        if (NUMBERS[kind]) {
            const { sample, range } = NUMBERS[kind];
            const at = number++;
            const isRange = phrase.numbers.filter((other) => other === kind).length > 1;
            return arabicDigits(numbers[at] ?? (isRange ? range[at] : sample[0]));
        }
        const most = MANY[kind];
        if (!most) return '«' + (quotes[quote++] ?? '') + '»';
        const values = quotes.slice(quote);
        while (values.length < most[0]) values.push('');
        quote = quotes.length;
        return values.map((value) => '«' + value + '»').join(kind === 'roots' ? ' و' : ' أو ');
    }) + conditions.join('');
}

/** «غفر ورحم» are two words; the «و» of «وعد» belongs to its root. */
function separateRoots(words, index) {
    return words.map((word, at) =>
        at && /^و..+/.test(word) && index && !knownRoot(word, index)?.root.startsWith('و') ? word.slice(1) : word);
}

/** The typed words in the spelling of the Quran: «رحمه» gives «رحمة», and «رحم» gives a word that begins with it. */
function quranSpelling(words) {
    const typed = words.join(' ');
    if (textProblem('text', typed) || isInQuran(typed, words.length > 1 ? 'phrase' : 'whole')) return typed;
    return completeText(typed, 1)[0]?.value ?? typed;
}

function suggestPhrases(request, options) {
    const parsed = readFrame(request);
    if (!parsed) return { items: [], needsRoots: false };
    let needsRoots = false;
    const { phrases, frames } = options.grammar;
    const typed = frames.get(parsed.frame);
    const typedWords = request.replace(/«[^»]*»|"[^"]*"|“[^”]*”/g, ' ').replace(PUNCTUATION, ' ').split(/\s+/).filter(Boolean);
    // Words of the conditions are kept as conditions.
    const left = parsed.words.filter((word) => word !== '«»' && !/^[0-9]+$/.test(word));
    const words = [];
    for (const word of typedWords) {
        const at = left.indexOf(fold(word));
        if (at < 0) continue;
        left.splice(at, 1);
        words.push(word);
    }
    const meaning = words.filter((word) => !FILLER.has(fold(word)));
    // Only then are several words several roots, and not one phrase.
    const aboutRoots = meaning.some((word) => /^(?:ال)?جذ/.test(fold(word)));
    const spelling = new Map();
    const spell = (list) => {
        const key = list.join(' ');
        if (!spelling.has(key)) spelling.set(key, quranSpelling(list));
        return spelling.get(key);
    };
    const found = [];
    const add = (phrase, score, quotes) => {
        const filled = { ...parsed, quotes };
        const many = MANY[phrase.quotes.at(-1)];
        const most = many ? phrase.quotes.length - 1 + many[1] : phrase.quotes.length;
        if (quotes.length > most || parsed.numbers.length > phrase.numbers.length || (parsed.listMode && !hasListModes(phrase))) return;
        // Never offer a text in a place that it does not fit.
        if (quotes.some((value, index) => value.trim() && textProblem(slotOf(phrase, index), value))) return;
        if (quotes.some((value, index) => isRootSlot(slotOf(phrase, index)) && value.trim())) {
            if (!options.index) {
                needsRoots = true;
                return;
            }
            // «الله غفور» has no single root.
            if (quotes !== parsed.quotes && /\s/.test(quotes[0])) return;
        }
        // Only words with related words are offered them.
        if (quotes.some((value, index) => value.trim() && slotOf(phrase, index) === 'near' && !hasRelated(value))) return;
        // Only a text that the Quran has can give results as typed.
        if (quotes !== parsed.quotes && !isRootSlot(slotOf(phrase, 0)) && !isInQuran(quotes[0])) return;
        const wording = write(phrase, filled);
        // What is offered must be understood; only a text may still be missing.
        if (!isUsable(wording, options)) return;
        found.push({ phrase, score, text: wording });
    };
    for (const phrase of phrases) {
        if (phrase === typed || phrase.hidden) continue;
        const continues = phrase.frames.some((frame) => frame.startsWith(parsed.frame));
        if (phrase.later && (!continues || !parsed.frame)) continue;
        if (continues) {
            add(phrase, 100, parsed.quotes);
            continue;
        }
        if (typed) continue;
        const other = [];
        let hits = 0;
        for (const word of meaning)
            if (fold(word).length > 1 && phrase.vocabulary.some((known) => known.startsWith(fold(word)))) hits++;
            else other.push(word);
        // The other words are the text to search for. Nothing that was typed is dropped.
        if (!other.length) {
            if (hits || (!meaning.length && !words.length && parsed.quotes.length)) add(phrase, 10 * hits, parsed.quotes);
        } else if (!parsed.quotes.length && phrase.quotes.length) 
            add(phrase, 10 * hits, phrase.quotes[0] === 'roots' && aboutRoots ? separateRoots(other, options.index) : [spell(other)]);
        // «بعد» may be a word to search for and not a part of the wording.
        if (hits && !parsed.quotes.length && phrase.order < 3 && meaning.length <= 6) add(phrase, 1, [spell(meaning)]);
    }
    // «من» only says «find» in «من فضلك», but it can be the word to search for too.
    if (!typed && !found.length && words.length && !meaning.length && !parsed.quotes.length)
        for (const phrase of phrases.slice(0, 5)) add(phrase, 0, [spell(words)]);
    const seen = new Set([request]);
    const items = found.sort((a, b) => b.score - a.score || a.phrase.order - b.phrase.order)
        .filter((item) => !seen.has(item.text) && seen.add(item.text))
        .slice(0, options.limit)
        .map((item) => ({ kind: 'phrase', label: item.text, hint: '', text: item.text, caret: caretFor(item.text) }));
    return { items, needsRoots };
}

/** Whether the last part is a text without quotation marks, which can still become any phrase. */
function endsPlain(request) {
    const { kind, start } = splitRequest(request, [...LINKS, ...CLAUSE_KINDS]).at(-1);
    const last = request.slice(start);
    return !CLAUSE_KINDS.includes(kind) && !/[«"“]/.test(last) && !match(toLatin(last), GRAMMARS[kind]);
}

/** What can be added to a complete request: another part, or a condition. */
function additionsTo(request, { index }) {
    const plain = splitRequest(request, [...LINKS, ...CLAUSE_KINDS]).length === 1 && !planPhrase(toLatin(request)) && plainText(toLatin(request));
    const { proposal, reading } = planRequest(request);
    const add = (kind, label, text, hint = '', caret = text.length) => ({ kind, label, hint, text, caret });
    // Texts that the Quran lacks can only be widened to their root; what follows them cannot be known yet.
    const hasText = !plain || isInQuran(plain.value);
    const works = (text) => text.length <= 640 && Boolean(planRequest(text)?.proposal);
    // «كلمة تتبعها» is any word, and not the word «كلمة».
    const anyWord = plain && isBareWord(request);
    const links = [add('next', AND + ' …', request + ' ' + AND, 'أضف جزءاً آخر في الآية نفسها'), ...[[NEXT, anyWord ? 'أي كلمة، ثم الجزء التالي' : 'أضف الجزء التالي', plain && !anyWord && writeText(plain, wholeWhenFound(plain.value).matchMode)],
        [JOIN, 'أكمل داخل الكلمة نفسها', plain && writeText(plain, 'contains')],
        [NEXT_AYAH, 'في الآية التالية مباشرة', plain && writeText(plain, 'contains')]]
        .map(([label, hint, start]) => add('next', label, (start || request) + ' ' + label + ' ', hint))]
        .filter((item) => hasText && works(item.text + '«الله»') && LINKS.includes(splitParts(item.text).at(-1).kind));
    const conditions = [];
    const offer = (label, hint, sample = '') => {
        const text = request + (/^و/.test(label) || label.startsWith('مع') ? ' ' : '، ') + label;
        const filled = sample ? text + sample : text;
        if (works(filled)) conditions.push(add('condition', sample ? label.trim() + ' …' : label, text, hint));
    };
    if (!reading.roots.includes(true) && index && canChooseRoots(proposal) &&
        reading.quotes.every((value) => value.split(/\s+/).some((word) => knownRoot(word, index)))) offer('مع المشتقات', 'كل كلمات الجذر');
    offer('في سورة ', 'كل سور القرآن', 'البقرة');
    offer(proposal.reference.surah && !proposal.reference.ayah ? 'آية ١' : 'في الآية رقم ١', 'غيّر الرقم');
    offer('في الآية الأخيرة', proposal.reference.surah ? 'آخر آية من السورة' : 'آخر آية من كل سورة');
    for (const phrase of CLAUSES) {
        const text = request + ' ' + write(phrase, { quotes: [], numbers: [], settings: {}, listMode: null });
        const samples = ['علم', 'رحم'];
        if (text.length <= 600 && planRequest(text.replace(/«»/g, () => '«' + samples.pop() + '»'))?.proposal)
            conditions.push(add('condition', text.slice(request.length + 1), text, '', caretFor(text)));
    }
    for (const [, label] of [...SETTINGS, ...LIST_MODES.slice(1), ...LIMITS]) if (!request.includes(label)) offer(label);
    return { links, conditions };
}

/**
 * The request up to its last complete part, and the words that begin an addition to it:
 * «ابحث عن نص «الله» في سو» is a complete request and «في سو».
 */
function beginningOf(request) {
    const typed = request.trimEnd();
    const last = splitParts(typed).at(-1);
    // Inside a text, or right after «تتبعها», only that place is completed.
    // «و» can begin a condition as well.
    if (!typed || quoteAt(typed, typed.length) || (last.kind !== 'and' && !typed.slice(last.start).trim())) return null;
    const wording = wordingOf(typed);
    const cuts = [...wording.matchAll(/\s+/g)].map((space) => space.index).slice(-5).reverse();
    for (const cut of [typed.length, ...cuts]) {
        const base = typed.slice(0, cut).replace(/[،,\s]+$/, '');
        if (/[«»"“”]/.test(typed.slice(cut))) return null;
        const words = fold(typed.slice(cut)).split(/\s+/).filter(Boolean);
        // «الله في» is in the Quran, but in «الله في الآ» the «في» begins a place.
        if (/\sفي$/.test(base) && words.length && ['سوره', 'الايه'].some((place) => place.startsWith(words[0]))) continue;
        if (base && planRequest(base)?.proposal) return { base, words };
    }
    return null;
}

/** The supported phrase for a text typed by itself. */
function writeText({ value, settings }, matchMode) {
    const intent = { whole: 'text_whole', phrase: 'text_phrase', contains: 'text_contains' }[matchMode];
    return write(PHRASES.find((phrase) => phrase.intent === intent), { quotes: [value], numbers: [], settings, listMode: null });
}

const GRAMMARS = { first: REQUESTS, head: AYAH, ayah: AYAH, and: AYAH, next: NEXT_PARTS, join: JOINED, clause: CONDITIONS, place: CONDITIONS };

/** Completions of the part at the cursor; the parts around it stay as they are. */
function suggestPart(request, caret, options) {
    const quoted = quoteAt(request, caret);
    const surahs = quoted ? [] : suggestSurah(request, caret, options);
    if (surahs.length) return { items: surahs, needsRoots: false };
    const part = splitRequest(request, [...LINKS, ...CLAUSE_KINDS]).findLast(({ start }) => start <= caret);
    const isFirst = part.kind === 'first';
    const start = part.start + /^\s*/.exec(request.slice(part.start, Math.max(caret, part.start)))[0].length;
    const before = request.slice(0, start) + (isFirst || part.kind === 'and' || /\s$/.test(request.slice(0, start)) ? '' : ' ');
    const after = request.slice(part.end);
    const typed = request.slice(start, part.end);
    // Everything that fits is listed when nothing was typed yet.
    const inside = { ...options, grammar: GRAMMARS[part.kind], limit: typed.trim() ? options.limit : Infinity };
    const at = Math.min(caret - start, typed.length);
    const quote = quoteAt(typed, at);
    const { items, needsRoots } = quote ? suggestText(typed, at, quote, inside) : suggestPhrases(typed, inside);
    if (isFirst && !after) return { items, needsRoots };
    const name = { head: request.slice(0, part.start).trim(), next: NEXT, join: JOIN, ayah: NEXT_AYAH }[part.kind];
    const link = part.kind === 'and' ? AND : name ? name + ' ' : '';
    const whole = items.map((item) => {
        const text = before + item.text.trimEnd() + (after && ' ') + after;
        // Once this part is complete, the cursor goes on to a text that is still missing after it.
        const isDone = item.caret >= item.text.trimEnd().length && /«\s*»/.test(after);
        return {
            ...item,
            label: item.kind === 'phrase' ? link + item.label : item.label,
            text,
            caret: isDone ? caretFor(text) : before.length + item.caret,
        };
    });
    if (part.kind === 'and' && !typed.trim()) whole.unshift({ kind: 'phrase', label: AND + '«»', hint: '', text: before + '«»' + (after && ' ') + after, caret: before.length + 1 });
    // «آية تشتمل على» can be the beginning of the phrases about two parts too.
    if (part.kind === 'head' && !after && !quote)
        whole.unshift(...suggestPhrases(request, { ...options, grammar: REQUESTS }).items
            .filter((item) => HEAD.test(item.text) && (typed.trim() || /^[^«]*«»/.test(item.text))));
    return {
        items: whole.filter((item) => {
            const plan = planRequest(item.text);
            return plan && (!plan.problem || /«\s*»/.test(item.text) || /«\S+ »/.test(item.text));
        }),
        needsRoots,
    };
}

/**
 * Completions for the request at the cursor: {items: [{kind, label, hint, text, caret}], needsRoots}.
 * kind: 'phrase', 'text', 'surah', 'next' for another part, or 'condition'.
 * text and caret are the whole request and the cursor after choosing an item.
 * index: the root index, or null while it is not loaded; needsRoots asks for it.
 * free: also complete texts in other wordings, for the model.
 */
export function suggest(request, caret = request.length, { index = null, limit = 20, free = false } = {}) {
    const options = { index, limit, free };
    const beginning = caret >= request.trimEnd().length ? beginningOf(request) : null;
    const additions = beginning && additionsTo(beginning.base, options);
    const begins = (item) => beginning.words.every((typed) => fold(item.label).split(/\s+/).some((known) => known.startsWith(typed)));
    const links = additions?.links.filter((item) => begins(item) && item.text !== request) ?? [];
    const conditions = additions?.conditions.filter(begins) ?? [];
    const isComplete = beginning && !beginning.words.length;
    // A complete request can only be added to, unless a space shows that its phrase is a longer one.
    const isPlain = isComplete && endsPlain(request.trimEnd());
    const isWhole = isComplete && !isPlain && !/\s$/.test(request);
    const { items, needsRoots } = isWhole ? { items: [], needsRoots: !index } : suggestPart(request, caret, options);
    if (items[0]?.kind === 'surah') return { items, needsRoots };
    const isAnd = splitParts(request).at(-1).kind === 'and' && !isComplete;
    const all = isAnd ? [...items, ...links, ...conditions] : isPlain ? [...items.slice(0, 1), ...links, ...items.slice(1), ...conditions] : [...links, ...conditions, ...items];
    const seen = new Set();
    return { items: all.filter((item) => !seen.has(item.text) && seen.add(item.text)), needsRoots };
}

export const supportedPhrases = PHRASES;
export const nextParts = PARTS;
export const joinedParts = JOINED_PARTS;
export const ayahParts = AYAH_PARTS;
export const clauses = CLAUSES;
