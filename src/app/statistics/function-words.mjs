// Particles, pronouns and the like («من», «الذين», «عليهم»): frequent in every surah, so they say little about one.
// Written without harakat, as wordKey() groups them. Proper names, nouns and verbs do not belong here.
const LEADS = ['', 'و', 'ف', 'أ', 'أو', 'أف'];
const ALONE = [
    'من', 'ما', 'لا', 'في', 'إن', 'أن', 'على', 'إلى', 'عن', 'إلا', 'ألا', 'لم', 'لن', 'لو', 'قد', 'لقد', 'هل', 'بل', 'بلى',
    'أم', 'أو', 'ثم', 'إذ', 'إذا', 'إذن', 'لما', 'كما', 'مما', 'عما', 'بما', 'فيما', 'إنما', 'أنما', 'كأنما', 'لمن', 'بمن', 'ممن', 'كمن',
    'أما', 'إما', 'حتى', 'لكن', 'كي', 'لكي', 'لكيلا', 'كيلا', 'ماذا', 'لفي', 'مع', 'بأن', 'لأن', 'لئلا', 'ألن', 'ألم', 'لولا', 'لوما', 'لئن', 'لعل', 'كأن', 'كلا', 'يا', 'سوف',
    'هو', 'هي', 'هم', 'هما', 'هن', 'أنا', 'أنت', 'أنتم', 'أنتما', 'نحن', 'لهو', 'لهي',
    'هذا', 'هذه', 'هذان', 'هؤلاء', 'ذلك', 'تلك', 'أولئك', 'ذلكم', 'كذلك', 'بذلك', 'لذلك', 'بهذا', 'لهذا', 'كذلكم', 'هاهنا', 'هنالك',
    'الذي', 'التي', 'الذين', 'اللاتي', 'اللائي', 'للذين', 'بالذي', 'كالذي', 'كالذين', 'بالذين', 'للذي', 'بالتي',
];
const WITH_PRONOUN = ['علي', 'إلي', 'ل', 'ب', 'في', 'من', 'عن', 'إن', 'أن', 'لكن', 'كأن', 'لعل', 'مع', 'بأن'];
const PRONOUNS = ['ه', 'ها', 'هم', 'هما', 'هن', 'ك', 'كم', 'كما', 'كن', 'نا'];
const FIRST_PERSON = ['إنا', 'أنا', 'بأنا', 'إني', 'أني', 'إنني', 'بأني', 'لي', 'بي', 'مني', 'عني', 'إلي', 'معي', 'لعلي', 'لكني'];
// Built by the rules below, but these letters are another word everywhere or nearly everywhere in the Quran: «أَهْل», «وَكُلًّا».
const OTHER_WORDS = ['أهل', 'أمن', 'وهن', 'أوهن', 'ولي', 'فلك', 'وبكم', 'أبكم', 'وبكما', 'وكلا', 'فكلا', 'ولهو', 'أوفي',
    'وكيلا', 'أمما', 'أبي', 'أيا', 'مننا', 'أوبي', 'أكلا'];

const words = new Set();
for (const lead of LEADS) {
    for (const word of [...ALONE, ...FIRST_PERSON]) words.add(lead + word);
    for (const word of WITH_PRONOUN) for (const pronoun of PRONOUNS) words.add(lead + word + pronoun);
}
for (const word of OTHER_WORDS) words.delete(word);

/** key: a word without harakat. */
export function isFunctionWord(key) {
    return words.has(key);
}
