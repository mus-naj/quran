import { all_ayat, all_suwar } from '../../generated/corpus.mjs';
import { QuranQueryBuilder } from '../../generated/query-builder.mjs';
import { compressText, expandText } from './link-codec.mjs';
import { toLatin } from './numerals.mjs';

const FATHATAN = "\u064B"; // ً
const DAMMATAN = "\u064C"; // ٌ
const KASRATAN = "\u064D"; // ٍ
const FATHA = "\u064E"; // َ
const DAMMA = "\u064F"; // ُ
const KASRA = "\u0650"; // ِ
const SHADDA = "\u0651"; // ّ
const SUKUN = "\u0652"; // ْ
const ANY_SINGLE_LETTER = "ـ"; //

const quran_symbols = "۩" + "ۜ" + "ۛ" + "ۚ" + "ۙ" + "ۘ" + "ۗ" + "ۖ";
const any_word_letter = '[^\\s' + quran_symbols + ']';
const alharakat_mufradah = FATHA + DAMMA + KASRA;
const alharakat_tanween = FATHATAN + DAMMATAN + KASRATAN;
const numbers = '1234567890';
const arabic_numbers = '١٢٣٤٥٦٧٨٩٠';
const alharakat_other = SHADDA + SUKUN;
const kul_alharakat = alharakat_mufradah + alharakat_tanween + alharakat_other + 'ٰ';
const huroof = 'ابتثجحخدذرزسشصطضظعغفقكلمنهوي';
const special_huroof = 'ةى';
const ahrof_alela = 'اويى';
const ahrof_hamzah = 'اأإآؤئءٰ';
const kul_huroof = ahrof_hamzah + huroof + special_huroof;
const kul_huroof_pattern = "[ا-يآؤئإأٱءٰ]";
const huroof_wa_harakat = kul_huroof + kul_alharakat;
var regex_flags = 'gud';

try {
    new RegExp("", regex_flags);
} catch (exp) {
    regex_flags = 'gd';
}

function arabic_to_english_number(number) {
    return numbers[arabic_numbers.search(number)];
}

//add space to beginning and end of ayat text
all_ayat.map(function (item) {
    item["text"] = " " + item["text"] + " ";
});

function optionalChars(str, number) {
    if (typeof number !== 'string') {
        number = '*';
    }

    return '[' + str + ']' + number;
}

function removeHarakatOfLastHarf(text) {
    //add space to end
    //search by harakat followed by space
    text = text + ' ';
    text = text.replace(new RegExp(optionalChars(kul_alharakat, '+') + ' ', regex_flags), ' ');//  preg_filter('/'.optionalChars(kul_alharakat).' /u',' ',$text.' ');
    return text.slice(0, -1); //removes last space
}

function addAfterEachLetter(add_str, str) {
    var str_result = '';

    var chars_arr = str.split("");

    var ignored_chars = '\uE002\uE003\uE004\uE006\uE008\uE010\uE011\uE012\uE013\uE014\uE015\uE016\uE017\uE018\uE019\uE01A:<>!{}+-.(|)[]*?؟$^ ْ' + numbers + kul_alharakat;
    const ignored_chars_arr = ignored_chars.split("");
    const count_chars = chars_arr.length;
    for (var i = 0; i < count_chars; i++) {
        const current_char = chars_arr[i];
        if (!ignored_chars.includes(current_char)) {
            str_result += "(?:" + current_char + add_str + ")";
        } else {
            str_result += current_char;
        }
    }

    return str_result;
}

/*
 * In four ayat the mushaf joins the lam to «ما» and parts it from its word: «فَمَالِ الَّذِينَ» (70:36), «فَمَالِ هَؤُلَاءِ» (4:78),
 * «مَالِ هَذَا» (18:49, 25:7). People type «فما للذين», so these words, typed one after the other, stand for both spellings.
 */
const typed_marks = '[' + FATHATAN + '-' + SUKUN + ']*';
const parted_lam = new RegExp(
    '(م' + typed_marks + 'ا' + typed_marks + ')' +
    // What compile() writes between two parts that may touch.
    '((?:\\(\\?= \\))? +(?:\\(\\?<= \\))?)(\\(\\?:\\. \\)\\{0,\\d+\\}\\??)?' +
    '(ل' + typed_marks + ')' +
    '(?:(ل' + typed_marks + 'ذ' + typed_marks + 'ي' + typed_marks + 'ن)|(?=ه' + typed_marks + '\u0670?(?:ذ' + typed_marks + 'ا|ؤ' + typed_marks + 'ل' + typed_marks + 'ا' + typed_marks + 'ء)))', 'g');
function withPartedLam(text) {
    return text.replace(parted_lam, function (typed, ma, space, gap, lam, rest) {
        return '(?:' + typed + '|' + ma + lam + space + (rest ? 'ا' + rest : '') + ')';
    });
}

/**
 * Whether a repeated group holds another repetition, such as «((.)+)+». Looking for one can take the browser
 * longer than anyone waits, and a link can carry any search, so it must not freeze the page of who opens it.
 * A group of one whole word, such as «( .)+», is safe: the space keeps its repetitions apart.
 */
function repeatsRepetition(text) {
    var repeat = /^(?:\+|\{\p{Nd}+(?:,\p{Nd}*)?\})/u;
    var starts = [];
    for (var index = 0; index < text.length; index++) {
        if (text[index] === '\\') index++;
        else if (text[index] === '(') starts.push(index + 1);
        else if (text[index] === ')' && starts.length) {
            var body = text.slice(starts.pop(), index).replace(/^\?:/, '');
            if (repeat.test(text.slice(index + 1)) && /[.+*{]/.test(body) && !/^(?: \.|\. )$/.test(body)) return true;
        }
    }
    return false;
}

function getRegexPatternForString(text, config) {
    if (repeatsRepetition(text)) return null;
    // Digits of other scripts act like 0-9. Bare Arabic digits keep their own handling below.
    text = text.replace(/\{[\p{Nd},]+\}/gu, toLatin)
        .replace(/(?![٠-٩])\p{Nd}/gu, toLatin);
    // The text writes a harakah before its shadda; people type them in either order.
    text = text.replace(/\u0651([\u064B-\u0650])/g, '$1' + SHADDA);
    text = withPartedLam(text);
    // The dagger alif after a harakah has no key, so «ذَلِكَ» also stands for «ذَٰلِكَ». Expanded last, as \uE008.
    text = text.replace(/[\u064B-\u0652]+(?![\u064B-\u0652\u0670])/g, '$&\uE008');
    // Protect per-block boundaries from whitespace and letter expansion.
    // Expand them after the remaining search language has been translated.
    text = text.replace(/\(\?<= \)/g, '\uE002').replace(/\(\?= \)/g, '\uE003');
    // Protect numeric repetition from letter expansion and the older syntax
    // that interprets bare numbers as backreferences.
    text = text.replace(/\(\?:ـ\)(?=\{\d+(?:,\d+)?\})/g, '\uE006');
    text = text.replace(/\{\d+(?:,\d+)?\}/g, function (quantifier) {
        return quantifier.replace(/[\d,]/g, function (character) { return character === ',' ? '\uE01A' : String.fromCharCode(0xE010 + Number(character)); });
    });

    text = text.replace(/\*/g,"**");

    let optional_kul_alharakat = optionalChars(kul_alharakat);
    text = addAfterEachLetter(optional_kul_alharakat, text);

    // use ".." to match any number of words, also right after or before the end of an ayah (\uE004)
    text = text.replace(/(^|\s|\uE004)\.\.(?=(\s|\uE004|$))/g, function (match, before, after) {
        return (before === '\uE004' ? before : ' ') + '.(?: .)*?' + (after ? '' : ' ');
    });
    //text = text.replace(/\s\.\.\s/g,"(?:\\s[^"++"])*\\s");

    // Keep whole-word wildcards separate from single-letter patterns. A dagger
    // alif can be both a letter and a mark; repeating letter-with-marks groups
    // makes long, unsuccessful word-gap searches backtrack exponentially.
    text = text.replace(/\./g, "\uE000");
    text = text.replace(/\*{2,}/g, "\uE001");

    text = text.replace(/ا/g, "[ٰا]");

    // use "_" to match single letter in a word
    text = text.replace(/[ـ_]/g, "(?:" + kul_huroof_pattern + optional_kul_alharakat + ")");

    text = text.replace(/؟/g, "?");

    text = text.replace(new RegExp("[" + arabic_numbers + "]", 'g'), function (number) {
        return arabic_to_english_number(number);
    });

    text = text.replace(/(\d)/g, "\\$1");

    var wordMatch = config.wordMatch || (config.excludePartOfWords ? 'whole' : 'contains');
    if (wordMatch === 'whole') {
        text = " " + text.trim() + " ";
    } else if (wordMatch === 'starts') {
        text = " " + text.trimStart();
    } else if (wordMatch === 'ends') {
        text = text.trimEnd() + " ";
    }

    // Outer word boundaries are assertions, not separators to consume. In
    // particular, do not include a following pause mark in the matched word.
    text = text.replace(/^ /, '\uE002').replace(/ $/, '\uE003');

    // A single optional path avoids exponentially many identical empty
    // separator matches when a word-gap spans a long verse.
    text = text.replace(/(?!^)\s+/g, "(?: [" + quran_symbols + "])* ");

    if (config.searchFromBeginning && config.searchOnEnd) {
        text = '^ ' + text.trim() + '(?=(?: [' + quran_symbols + '])* $)';  // trims text and adds space after ^ and before $
    } else if (config.searchFromBeginning) {
        text = '^ ' + text.trimStart();  // trims starting space from text and adds space after ^
    } else if (config.searchOnEnd) {
        text = text.trimEnd() + '(?=(?: [' + quran_symbols + '])* $)';  // trims ending space from text and adds space before $
    }

    // ignore the first and the last spaces to allow matching the direct next word
    text = text.replace(/^ /, "(?<= )");
    text = text.replace(/ $/, "(?= )");

    // The same word language, with one unambiguous character class after the
    // first letter. Expand after the user-facing search syntax is translated.
    var wordPattern = kul_huroof_pattern + kul_huroof_pattern.slice(0, -1) + kul_alharakat + ']*';
    text = text.replace(/\uE000/g, '(?:' + wordPattern + ')');
    text = text.replace(/\uE001/g, '(?:' + wordPattern + ')?');
    text = text.replace(/\uE002/g, '(?<= )').replace(/\uE003/g, '(?= )');
    text = text.replace(/\uE008/g, 'ٰ?');
    text = text.replace(/\uE006/g, '(?:[ا-يآؤئإأٱء]' + optional_kul_alharakat + ')');
    text = text.replace(/[\uE010-\uE01A]/g, function (character) { return character === '\uE01A' ? ',' : String(character.charCodeAt(0) - 0xE010); });

    text = text.replace(/\uE004/g, '(?: [' + quran_symbols + '])* \uE004 ');

    try {
        text = new RegExp(text, regex_flags);
    } catch (error) {
        return null;
    }

    return text;
}

// Versioned base64url keeps browser copying and chat linkification from
// decoding Arabic, spaces or structured query JSON into the visible URL.
/*
 * The search page's parts: the query builder's parts plus «كلمات من جذر».
 * js/query-builder.js stays byte-for-byte unchanged (the search assistant's model is bound to its hash),
 * so a root part compiles here: the root panel stores the whole-word alternatives of the chosen words
 * in block.query, and compile() puts them where a placeholder word stands.
 * The «متجاورتان أو بينهما كلمة أو أكثر» distance (gapMode 'any') compiles here the same way.
 * «آية تجمع جذور كلمتين أو أكثر» (allRoots) is a condition on the ayah, like «شرط استبعاد»: it has no place among
 * the other parts, and compile() returns it in requirements. With no other part to find, its words are the matches.
 * «فاصل آية» can also mean «anywhere in the next ayah» (ayahMode 'anywhere'): compile() writes ANYWHERE_BREAK there,
 * and the search page looks for the query on each side of it by itself.
 * «ومعه في الآية نفسها» (sameAyah) does the same within one ayah: SAME_AYAH stands between parts that may come in any
 * order and at any distance.
 */
var ANYWHERE_BREAK = '\uE005', SAME_AYAH = '\uE007';
var QuranSearchBlocks = (function () {
    var rootType = {value: 'root', label: 'كلمات من جذر', hint: 'اكتب جذراً مثل «ر ح م» أو أي كلمة، فتطابق كل كلمات هذا الجذر في القرآن كلماتٍ كاملة. يمكنك اختيار ما تريد من كلماته.'};
    var types = QuranQueryBuilder.types.slice();
    types.splice(types.findIndex(function (type) { return type.value === 'alternatives'; }) + 1, 0, rootType);
    var allRootsType = {value: 'allRoots', label: 'آية تجمع جذور كلمتين أو أكثر', hint: 'اكتب كلمتين أو أكثر، أو جذورها، فتظهر الآيات التي وردت فيها كلمة من كل جذر، بأي ترتيب ومهما تباعدت.'};
    types.splice(types.indexOf(rootType) + 1, 0, allRootsType);
    var relatedType = {value: 'related', label: 'كلمات متقاربة المعنى', hint: 'اكتب كلمة مثل «الماء»، فتطابق كلمات قريبة منها في المعنى وردت في القرآن، مثل البحر والنهر والسحاب. يمكنك اختيار ما تريد منها.'};
    types.splice(types.indexOf(rootType) + 1, 0, relatedType);
    var sameAyahType = {value: 'sameAyah', label: 'ومعه في الآية نفسها', hint: 'ضعه بين جزأين لتظهر الآيات التي ورد فيها كل منهما، بأي ترتيب ومهما تباعدا. ويمكنك تكراره لأجزاء أخرى.'};
    types.splice(types.findIndex(function (type) { return type.value === 'ayahBreak'; }) + 1, 0, sameAyahType);
    var minRoots = 2, maxRoots = 10;
    // New «المسافة بين عبارتين» parts start with this distance. normalise() keeps the older default,
    // because saved links leave out 'atLeastOne'.
    var anyGap = {value: 'any', label: 'متجاورتان أو بينهما كلمة أو أكثر'};
    var gapModes = [anyGap].concat(QuranQueryBuilder.gapModes);
    var ayahModes = [
        {value: 'edge', label: 'آخر الآية ثم أول الآية التالية'},
        {value: 'anywhere', label: 'في أي موضع من الآيتين'}
    ];
    // No ayah has this many words. The lazy count stops at the nearest second phrase, like «كلمة واحدة أو أكثر».
    var anyGapQuery = ' (?:. ){0,200}?', widestRange = {gapMode: 'range', gapMin: 0, gapMax: 50}, widestRangeQuery = ' (?:. ){0,50}';
    // Whole-word alternatives of fully vowelled Quran words, exactly as the root panel writes them.
    var rootWord = '\\(\\?<= \\)[\\u0621-\\u063A\\u0641-\\u065F\\u0670\\u0671\\u06D6-\\u06ED ]+\\(\\?= \\)';
    var rootQueryPattern = new RegExp('^(?:' + rootWord + '|\\(\\?:' + rootWord + '(?:\\|' + rootWord + ')*\\))$');

    // «كل كلمات الجذر» on words inside other parts: each entry widens one typed word to every Quran word of its root.
    // An entry is {field: 'value' | 'endValue' | 'choice:N', word: index among the field's words, text, root, query}.
    var rootWordTypes = ['text', 'alternatives', 'exclude', 'between', 'context'];
    function fieldText(block, field) {
        if (field === 'value' || field === 'endValue') return typeof block[field] === 'string' ? block[field] : '';
        var choice = /^choice:(\d+)$/.exec(field || '');
        var item = choice && Array.isArray(block.choices) ? block.choices[Number(choice[1])] : null;
        return item && typeof item.value === 'string' ? item.value : '';
    }
    function fieldWords(text) {
        return String(text || '').trim().split(/\s+/).filter(Boolean);
    }
    function rootWordFields(block) {
        if (!block || !rootWordTypes.includes(block.type)) return [];
        if (block.type === 'text') return ['value'];
        if (block.type === 'between') return ['value', 'endValue'];
        if (block.type === 'context') return ['value'];
        return (block.choices || []).map(function (_, index) { return 'choice:' + index; });
    }
    /** The entries that still name the word typed at their place; a one-word «كلمة أو عبارة» uses the root part instead. */
    function activeRootWords(block) {
        if (!block || !Array.isArray(block.rootWords)) return [];
        var fields = rootWordFields(block);
        return block.rootWords.filter(function (entry, index, all) {
            if (!entry || !fields.includes(entry.field) || !rootQueryPattern.test(entry.query || '')) return false;
            var words = fieldWords(fieldText(block, entry.field));
            if (block.type === 'text' && words.length < 2) return false;
            return words[entry.word] === entry.text && all.findIndex(function (other) {
                return other && other.field === entry.field && other.word === entry.word;
            }) === index;
        });
    }
    function rootWordPlaceholder(index) {
        return 'ظغظ' + 'ص'.repeat(index + 1) + 'ظغظ';
    }
    function replaceWord(text, wordIndex, replacement) {
        var seen = -1;
        return String(text).split(/(\s+)/).map(function (part) {
            if (!part || /^\s+$/.test(part)) return part;
            seen++;
            return seen === wordIndex ? replacement : part;
        }).join('');
    }
    /** Copies of the blocks with each widened word swapped for a placeholder, and what each placeholder stands for. */
    function withRootWords(blocks) {
        var swaps = [];
        var copies = blocks.map(function (block) {
            var entries = activeRootWords(block);
            if (!entries.length) return block;
            var copy = Object.assign({}, block);
            if (Array.isArray(block.choices)) copy.choices = block.choices.map(function (choice) { return Object.assign({}, choice); });
            entries.forEach(function (entry) {
                var mark = rootWordPlaceholder(swaps.length);
                swaps.push({placeholder: mark, query: entry.query});
                var choice = /^choice:(\d+)$/.exec(entry.field);
                if (choice) copy.choices[Number(choice[1])].value = replaceWord(copy.choices[Number(choice[1])].value, entry.word, mark);
                else copy[entry.field] = replaceWord(copy[entry.field], entry.word, mark);
            });
            return copy;
        });
        return {blocks: copies, swaps: swaps};
    }
    function rootWordsEntries(value) {
        return Array.isArray(value) ? value.filter(function (entry) {
            return entry && typeof entry.field === 'string' && Number.isInteger(entry.word) && entry.word >= 0
                && typeof entry.text === 'string' && typeof entry.root === 'string' && typeof entry.query === 'string';
        }).map(function (entry) {
            return {field: entry.field, word: entry.word, text: entry.text, root: entry.root, query: entry.query};
        }) : [];
    }

    function placeholder(index) {
        return 'ظغظ' + 'ض'.repeat(index + 1) + 'ظغظ';
    }
    function rootFields(block) {
        return Object.assign(block, {
            root: typeof block.root === 'string' ? block.root : '',
            lemmas: Array.isArray(block.lemmas) ? block.lemmas.filter(function (lemma) { return typeof lemma === 'string'; }) : [],
            query: typeof block.query === 'string' ? block.query : '',
        });
    }
    function relatedFields(block) {
        delete block.root;
        var group = typeof block.group === 'string' ? block.group : '';
        rootFields(block);
        delete block.root;
        return Object.assign(block, {group: group});
    }
    /** Parts that match a list of whole Quran words. */
    function isWordList(block) {
        return Boolean(block) && (block.type === 'root' || block.type === relatedType.value);
    }
    function rootEntry(entry) {
        entry = entry || {};
        return rootFields({value: typeof entry.value === 'string' ? entry.value : '', root: entry.root, lemmas: entry.lemmas, query: entry.query});
    }
    function rootEntries(entries) {
        var result = (Array.isArray(entries) ? entries : []).slice(0, maxRoots).map(rootEntry);
        while (result.length < minRoots) result.push(rootEntry());
        return result;
    }
    /** Each word typed before becomes one root; «ر ح م» is one root already. */
    function typedRoots(value) {
        var words = fieldWords(value);
        if (words.length && words.every(function (word) { return word.length === 1; })) words = [words.join(' ')];
        return rootEntries(words.map(function (word) { return {value: word}; }));
    }
    /** Parts that set a condition on the ayah and take no place in the order of the other parts. */
    function isCondition(block) {
        return Boolean(block) && (block.type === 'exclude' || block.type === allRootsType.value);
    }
    function create(type, value) {
        if (type === allRootsType.value) return Object.assign(QuranQueryBuilder.create(type), {roots: typedRoots(value)});
        var block = QuranQueryBuilder.create(type, value);
        if (type === 'between') block.gapMode = anyGap.value;
        if (type === 'ayahBreak') block.ayahMode = 'edge';
        if (type === relatedType.value) return relatedFields(Object.assign(block, {matchMode: 'whole'}));
        return type === 'root' ? rootFields(Object.assign(block, {matchMode: 'whole'})) : block;
    }
    function normalise(blocks) {
        return QuranQueryBuilder.normalise(blocks).map(function (block) {
            if (block.type === 'root') return rootFields(block);
            if (block.type === relatedType.value) return relatedFields(block);
            if (block.type === 'ayahBreak') return Object.assign(block, {ayahMode: block.ayahMode === 'anywhere' ? 'anywhere' : 'edge'});
            if (block.type === allRootsType.value) return Object.assign(block, {roots: rootEntries(block.roots)});
            if ('rootWords' in block) {
                var entries = rootWordsEntries(block.rootWords);
                if (entries.length) block.rootWords = entries;
                else delete block.rootWords;
            }
            return block;
        });
    }
    function asText(block, index) {
        return Object.assign({}, block, {type: 'text', value: placeholder(index), matchMode: 'whole'});
    }
    function hasAnyGap(block) {
        return Boolean(block) && block.type === 'between' && block.gapMode === anyGap.value;
    }
    function allRootsError(block, number) {
        var entries = Array.isArray(block.roots) ? block.roots : [];
        if (entries.length < minRoots || entries.length > maxRoots) return 'أضف من ' + minRoots + ' إلى ' + maxRoots + ' جذور في الجزء ' + number + '.';
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i] || {}, place = 'الكلمة ' + (i + 1) + ' من الجزء ' + number;
            if (!String(entry.value || '').trim()) return 'اكتب ' + place + '، أو احذفها.';
            if (!entry.root) return 'لم يُعثر على جذر «' + entry.value + '» في ' + place + '. اكتب كلمة أخرى أو احذفها.';
            if (!rootQueryPattern.test(entry.query || '')) return 'اختر كلمة واحدة على الأقل من كلمات جذر ' + place + '.';
            var same = entries.findIndex(function (other) { return other.query === entry.query; });
            if (same < i) return '«' + entries[same].value + '» و«' + entry.value + '» من الجذر نفسه في الجزء ' + number + '. اكتب كلمة من جذر آخر.';
        }
        return '';
    }
    /** One whole-word pattern for the words of all the given root queries. */
    function anyRootQuery(queries) {
        var words = Array.from(new Set(queries.flatMap(function (query) { return query.match(new RegExp(rootWord, 'g')); })));
        return words.length === 1 ? words[0] : '(?:' + words.join('|') + ')';
    }
    function isAnywhereBreak(block) {
        return Boolean(block) && block.type === 'ayahBreak' && block.ayahMode === 'anywhere';
    }
    function isSameAyah(block) {
        return Boolean(block) && block.type === sameAyahType.value;
    }
    /** Parts that stand between two others and find nothing themselves. */
    function isBreak(block) {
        return Boolean(block) && (block.type === 'ayahBreak' || isSameAyah(block));
    }
    function compile(blocks) {
        if (!Array.isArray(blocks) || !blocks.some(function (block) { return isAnywhereBreak(block) || isSameAyah(block); })) return compileConditions(blocks);
        var placed = blocks.filter(function (block) { return !isCondition(block); });
        if (placed.some(function (block, index) { return isSameAyah(block) && (!index || index === placed.length - 1 || isBreak(placed[index - 1]) || isBreak(placed[index + 1])); }))
            return {error: 'ضع «' + sameAyahType.label + '» بين جزأين للبحث.'};
        var compiled = compileConditions(blocks.map(function (block) {
            return isSameAyah(block) ? Object.assign({}, block, {type: 'ayahBreak'}) : block;
        }));
        if (compiled.error) return compiled;
        // Only the breaks write this character, in their own order.
        var breaks = blocks.filter(isBreak), next = 0;
        return Object.assign({}, compiled, {query: compiled.query.replace(/\uE004/g, function (edge) {
            var block = breaks[next++];
            return isSameAyah(block) ? SAME_AYAH : isAnywhereBreak(block) ? ANYWHERE_BREAK : edge;
        })});
    }
    function compileConditions(blocks) {
        if (!Array.isArray(blocks) || !blocks.some(function (block) { return block && block.type === allRootsType.value; })) return compileOrdered(blocks);
        // Stand-ins keep the numbering of the parts in error messages: an exclusion that is dropped afterwards or,
        // when no other part says what to find, one word that stands for the words of all the roots.
        var standIn = 'ظغظطظغظ', requirements = [], alone = blocks.every(isCondition), first = true;
        for (var i = 0; i < blocks.length; i++) {
            if (!blocks[i] || blocks[i].type !== allRootsType.value) continue;
            var error = allRootsError(blocks[i], i + 1);
            if (error) return {error: error};
            requirements.push(blocks[i].roots.map(function (entry) { return entry.query; }));
        }
        var compiled = compileOrdered(blocks.map(function (block) {
            if (!block || block.type !== allRootsType.value) return block;
            if (alone && first) {
                first = false;
                return Object.assign(QuranQueryBuilder.create('text', standIn), {matchMode: 'whole'});
            }
            return Object.assign(QuranQueryBuilder.create('exclude'), {choices: [{value: standIn}]});
        }));
        if (compiled.error) return compiled;
        return {
            query: alone ? compiled.query.split('(?<= )' + standIn + '(?= )').join(anyRootQuery(requirements.flat())) : compiled.query,
            exclusions: compiled.exclusions.filter(function (rule) { return !rule.query.includes(standIn); }),
            requirements: requirements
        };
    }
    function compileOrdered(blocks) {
        if (!Array.isArray(blocks)) return QuranQueryBuilder.compile(blocks);
        var widened = withRootWords(blocks);
        var result = compileParts(widened.blocks);
        if (result.error || !widened.swaps.length) return result;
        function swap(query) {
            widened.swaps.forEach(function (item) { query = query.split(item.placeholder).join(item.query); });
            return query;
        }
        return {query: swap(result.query), exclusions: (result.exclusions || []).map(function (exclusion) {
            return Object.assign({}, exclusion, {query: swap(exclusion.query)});
        })};
    }
    function compileParts(blocks) {
        var parts = [];
        for (var i = 0; i < blocks.length; i++) {
            var block = blocks[i];
            if (hasAnyGap(block)) {
                parts.push(block);
                continue;
            }
            if (!isWordList(block)) continue;
            if (block.type === relatedType.value) {
                if (!String(block.value || '').trim()) return {error: 'اكتب كلمة في الجزء ' + (i + 1) + '، أو احذف هذا الجزء.'};
                if (!block.group) return {error: 'لا توجد كلمات متقاربة مع «' + block.value + '» في الجزء ' + (i + 1) + '. اكتب كلمة أخرى.'};
                if (!rootQueryPattern.test(block.query || '')) return {error: 'اختر كلمة واحدة على الأقل من الكلمات المتقاربة في الجزء ' + (i + 1) + '.'};
                parts.push(block);
                continue;
            }
            if (!block.root || !block.value || !String(block.value).trim()) return {error: 'اكتب جذراً أو كلمة في الجزء ' + (i + 1) + '، أو احذف هذا الجزء.'};
            if (!rootQueryPattern.test(block.query || '')) return {error: 'اختر كلمة واحدة على الأقل من كلمات الجذر في الجزء ' + (i + 1) + '.'};
            parts.push(block);
        }
        if (!parts.length) return QuranQueryBuilder.compile(blocks);
        // Check the phrases first, so that an error names the right part.
        var checked = QuranQueryBuilder.compile(blocks.map(function (block) {
            if (hasAnyGap(block)) return Object.assign({}, block, widestRange);
            return isWordList(block) ? asText(block, 0) : block;
        }));
        if (checked.error) return checked;
        var compiled = QuranQueryBuilder.compile(blocks.map(function (block) {
            var index = parts.indexOf(block);
            return index === -1 ? block : asText(block, index);
        }));
        if (compiled.error) return compiled;
        var query = compiled.query;
        parts.forEach(function (part, index) {
            var partQuery = isWordList(part) ? part.query
                : QuranQueryBuilder.compile([Object.assign({}, part, widestRange)]).query.split(widestRangeQuery).join(anyGapQuery);
            query = query.split('(?<= )' + placeholder(index) + '(?= )').join(partQuery);
        });
        return {query: query, exclusions: compiled.exclusions};
    }
    function distanceDescription(block) {
        return hasAnyGap(block) ? anyGap.label : QuranQueryBuilder.distanceDescription(block);
    }
    function preview(block) {
        if (hasAnyGap(block)) {
            return anyGapPreview(block) + rootWordsPreview(block);
        }
        if (block.type === allRootsType.value) {
            return 'آية فيها كلمة من كل جذر، بأي ترتيب: ' + (block.roots || []).map(function (entry) {
                if (!entry.root) return '«' + (entry.value || 'لم يُكتب بعد') + '»';
                return '«' + Array.from(entry.root).join(' ') + '»' + (entry.lemmas && entry.lemmas.length ? ' (' + entry.lemmas.join('، ') + ')' : '');
            }).join(' و');
        }
        if (block.type === relatedType.value) {
            return 'كلمات متقاربة مع «' + (block.value || 'لم تُكتب بعد') + '»' + (block.lemmas && block.lemmas.length ? ': ' + block.lemmas.join('، ') : '');
        }
        if (isSameAyah(block)) return 'ومعه في الآية نفسها ← بأي ترتيب';
        if (isAnywhereBreak(block)) return 'فاصل آية ← في أي موضع من الآية التالية في السورة نفسها';
        if (block.type !== 'root') return QuranQueryBuilder.preview(block) + rootWordsPreview(block);
        return rootPreview(block);
    }
    function rootWordsPreview(block) {
        var entries = activeRootWords(block);
        return entries.length ? '؛ مع كل كلمات جذر ' + entries.map(function (entry) {
            return '«' + entry.text + '» (' + Array.from(entry.root).join(' ') + ')';
        }).join(' و') : '';
    }
    function anyGapPreview(block) {
        var adjacent = Object.assign({}, block, {gapMode: 'adjacent'});
        return QuranQueryBuilder.preview(adjacent).replace('»؛ ' + QuranQueryBuilder.distanceDescription(adjacent), function () { return '»؛ ' + anyGap.label; });
    }
    function rootPreview(block) {
        if (!block.root) return 'كلمات من جذر «' + (block.value || 'لم يُكتب بعد') + '»';
        return 'كلمات الجذر «' + Array.from(block.root).join(' ') + '»' +
            (block.lemmas && block.lemmas.length ? ': ' + block.lemmas.join('، ') : ': كل كلماته');
    }
    function separates(left, right) {
        return QuranQueryBuilder.separates(isWordList(left) ? asText(left, 0) : left, isWordList(right) ? asText(right, 0) : right);
    }
    return Object.assign({}, QuranQueryBuilder, {types: types, gapModes: gapModes, ayahModes: ayahModes, isAnywhereBreak: isAnywhereBreak, isSameAyah: isSameAyah, isBreak: isBreak, distanceDescription: distanceDescription, create: create, normalise: normalise, compile: compile, preview: preview, separates: separates, isCondition: isCondition, rootEntry: rootEntry, minRoots: minRoots, maxRoots: maxRoots, rootWordFields: rootWordFields, activeRootWords: activeRootWords, fieldWords: fieldWords, fieldText: fieldText});
}());

var QuranSearchLink = {
    compact: function (params) {
        var compact = Object.assign({}, params);
        try {
            var blocks = QuranSearchBlocks.normalise(JSON.parse(params.qb));
            if (QuranSearchBlocks.compile(blocks).query === params.s) {
                compact.qb = JSON.stringify(blocks.map(function (block) {
                    // Leave out only what normalise() puts back when the link opens.
                    var defaults = QuranSearchBlocks.normalise([{type: block.type}])[0], result = {type: block.type};
                    Object.keys(defaults).forEach(function (key) {
                        if (key !== 'type' && JSON.stringify(block[key]) !== JSON.stringify(defaults[key])) result[key] = block[key];
                    });
                    if (block.rootWords) result.rootWords = block.rootWords;
                    return result;
                }));
            }
        } catch (error) { /* Preserve older advanced links verbatim. */ }
        Object.keys(compact).forEach(function (key) {
            if (compact[key] === undefined || compact[key] === null || compact[key] === '') delete compact[key];
        });
        if (compact.word_match === 'contains' && !compact.exclude_part_of_words) delete compact.word_match;
        return compact;
    },
    // The short form, for page addresses.
    encode: function (params) {
        params = QuranSearchLink.compact(params);
        try {
            var blocks = JSON.parse(params.qb);
            if (Array.isArray(blocks) && JSON.stringify(blocks) === params.qb) {
                // The parts are kept as they are, not as quoted text, and the search text is made from them again.
                if (QuranSearchBlocks.compile(QuranSearchBlocks.normalise(blocks)).query === params.s) delete params.s;
                params = Object.assign({qb: null}, params, {qb: blocks});
            }
        } catch (error) { /* Keep a search without valid parts as it is. */ }
        return 'v2.' + compressText(JSON.stringify(params));
    },
    // The form without compression, for the search library. Its saved files must open in older copies of the site too.
    encodePlain: function (params) {
        params = QuranSearchLink.compact(params);
        var bytes = encodeURIComponent(JSON.stringify(params)).replace(/%([0-9A-F]{2})/g, function (_, hex) {
            return String.fromCharCode(parseInt(hex, 16));
        });
        return 'v1.' + btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    isShort: function (q) {
        return typeof q === 'string' && q.startsWith('v2.');
    },
    decode: function (q) {
        if (QuranSearchLink.isShort(q)) {
            var params = JSON.parse(expandText(q.slice(3)));
            if (params && Array.isArray(params.qb)) {
                if (params.s === undefined) params.s = QuranSearchBlocks.compile(QuranSearchBlocks.normalise(params.qb)).query;
                params.qb = JSON.stringify(params.qb);
            }
            return params;
        }
        var bytes = atob(q.slice(3).replace(/-/g, '+').replace(/_/g, '/'));
        return JSON.parse(decodeURIComponent(Array.from(bytes).map(function (byte) {
            return '%' + byte.charCodeAt(0).toString(16).padStart(2, '0');
        }).join('')));
    },
    parameters: function (raw) {
        if (typeof raw.q !== 'string' || !/^v[12]\.[A-Za-z0-9_-]+$/.test(raw.q)) return raw;
        try {
            var decoded = QuranSearchLink.decode(raw.q);
            if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return raw;
            if (typeof decoded.qb === 'string') {
                try {
                    var blocks = JSON.parse(decoded.qb);
                    if (Array.isArray(blocks)) decoded.qb = JSON.stringify(QuranSearchBlocks.normalise(blocks));
                } catch (error) { /* Legacy builder validation handles invalid data. */ }
            }
            return Object.assign({}, decoded, Object.keys(raw).reduce(function (params, key) {
                if (key !== 'q') params[key] = raw[key];
                return params;
            }, {}));
        } catch (error) { return raw; }
    }
};

// Counts and exports always use the same filtered result groups.
var QuranResults = {
    summary: function (groups) {
        var ayat = new Set(), values = new Set(), occurrences = 0, capturedValues = 0;
        groups.forEach(function (group) {
            occurrences += group.occurrenceCount;
            capturedValues += group.matched.length;
            group.matched.forEach(function (value) { values.add(value); });
            group.ayat.forEach(function (ayah) { ayat.add(ayah.sura_id + ':' + ayah.verse_id); });
        });
        return {groups: groups.length, ayat: ayat.size, occurrences: occurrences, values: capturedValues, distinctValues: values.size};
    },
    csv: function (rows) {
        return '\uFEFF' + rows.map(function (row) {
            return row.map(function (cell) {
                var text = String(cell === null || cell === undefined ? '' : cell);
                if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
                return '"' + text.replace(/"/g, '""') + '"';
            }).join(',');
        }).join('\r\n') + '\r\n';
    },
    frequencyRows: function (groups, suwar, base) {
        var counts = new Map();
        groups.forEach(function (group) {
            group.matched.forEach(function (value) {
                if (!counts.has(value)) counts.set(value, {count: 0, ayat: new Map()});
                var entry = counts.get(value); entry.count++;
                group.ayat.forEach(function (ayah) { entry.ayat.set(ayah.sura_id + ':' + ayah.verse_id, ayah); });
            });
        });
        return [['النص المطابق أو الملتقط', 'عدد التكرارات', 'السور المشاركة', 'مراجع الآيات المشاركة', 'روابط الآيات المشاركة']].concat(Array.from(counts).sort(function (a, b) {
            return b[1].count - a[1].count || a[0].localeCompare(b[0]);
        }).map(function (item) {
            var ayat = Array.from(item[1].ayat.values());
            var titles = new Set(ayat.map(function (ayah) { return suwar ? suwar[ayah.sura_id - 1].title : String(ayah.sura_id); }));
            return [item[0], item[1].count, Array.from(titles).join('، '), Array.from(item[1].ayat.keys()).join('، '), ayat.map(function (ayah) {
                return (base || '') + '#!/surah?id=' + ayah.sura_id + '#ayah-' + ayah.verse_id;
            }).join('\n')];
        }));
    },
    // Office files refuse an address with a second «#», so these links name the ayah in the query.
    ayahRows: function (groups, suwar, base) {
        var ayat = new Map();
        groups.forEach(function (group, index) {
            group.ayat.forEach(function (ayah) {
                var key = ayah.sura_id + ':' + ayah.verse_id;
                if (!ayat.has(key)) ayat.set(key, {ayah: ayah, groups: []});
                ayat.get(key).groups.push(index + 1);
            });
        });
        return [['السورة', 'رقم السورة', 'رقم الآية', 'نص الآية', 'مجموعات المطابقة', 'الرابط']].concat(Array.from(ayat.values()).map(function (item) {
            var ayah = item.ayah;
            return [suwar[ayah.sura_id - 1].title, ayah.sura_id, ayah.verse_id, ayah.text.trim(), item.groups.join('، '), base + '#!/surah?id=' + ayah.sura_id + '&ayat=' + ayah.verse_id];
        }));
    }
};

var uniqueItems = function (data, key) {
    var result = new Set();

    for (var i = 0; i < data.length; i++) {
        const values_arr = valueShouldBeArray(data[i][key]);

        for (var j = 0; j < values_arr.length; j++) {
            const value = values_arr[j];
            result.add(value);
        }
    }

    return Array.from(result);
};

function valueShouldBeArray(variable) {
    if (Array.isArray(variable)) {
        return variable;
    } else {
        return [variable];
    }
}

var countByAttributes = function (data, attributes) {
    var countedData = [];
    for (var i = 0; i < attributes.length; i++) {
        var str = attributes[i];
        //countedData[str]=0;
        countedData[str] = [];
    }

    //var cleanArray=[];

    for (var i = 0; i < data.length; i++) {
        for (var j = 0; j < attributes.length; j++) {
            const data_attribute = attributes[j];
            var currentAttributeData = data[i][data_attribute];

            //insure it is an array:
            var currentDataArray = valueShouldBeArray(currentAttributeData);

            for (var k = 0; k < currentDataArray.length; k++) {
                const currentData = currentDataArray[k];
                if (typeof countedData[data_attribute][currentData] === 'number') {
                    countedData[data_attribute][currentData]++;
                } else {
                    countedData[data_attribute][currentData] = 1;
                }
            }

        }

        //cleanArray[data_attribute]=[];
        //var countedData2 = countedData[data_attribute];
        //for(var key in countedData2) {
        //    cleanArray[data_attribute]={'attribute_value':key,'count':countedData2[key]};
        //}
    }

    return countedData;
};

function replaceRange(string, start, end, substitute) {
    return string.substring(0, start) + substitute + string.substring(end);
}

function highlightText(input, regex, highlightOnlyGroups) {
    let startHighlightTag = "<span class='highlightedText'>";
    let endHighlightTag = "</span>";
    let startHighlightTagLength = startHighlightTag.length;
    let endHighlightTagLength = endHighlightTag.length;
    let addedStartTagsIndices = [];
    let addedEndTagsIndices = [];
    var highlightedText = input;

    function getModifiedContentsLengthBefore(start) {
        let startTagsLength = addedStartTagsIndices.filter((index) => index <= start).length * startHighlightTagLength;
        let endTagsLength = addedEndTagsIndices.filter((index) => index <= start).length * endHighlightTagLength;
        return startTagsLength + endTagsLength;
    }

    var matches = null;
    while (matches = regex.exec(input)) {
        if (matches.length === 0 || (matches[0] + "").trim() == "") {
            if (regex.lastIndex === matches.index) {
                // prevent infinite loop
                regex.lastIndex += 1;
            }
            continue;
        }

        // highlight only captured groups
        if (highlightOnlyGroups && matches.length > 1) {
            matches.shift(1);
            matches.indices.shift(1);
        }

        for (let i = 0; i < matches.length; i++) {
            let currentMatch = matches[i];
            let currentMatchIndex = matches.indices[i];
            if (!currentMatchIndex) {
                continue;
            }
            let start = currentMatchIndex[0];
            let modifiedStart = start + getModifiedContentsLengthBefore(start);
            let end = currentMatchIndex[1];
            let length = end - start;
            let modifiedEnd = modifiedStart + length;
            addedStartTagsIndices.push(start);
            addedEndTagsIndices.push(end);
            highlightedText = replaceRange(highlightedText, modifiedStart, modifiedEnd, startHighlightTag + currentMatch + endHighlightTag);
        }
    }

    return highlightedText;
}

// Render only accepted occurrences when a word-level exclusion removes some
// matches from a verse. Merge touching ranges so the markup stays balanced.
function highlightRanges(text, ranges) {
    var merged = [];
    ranges.slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (range) {
        var previous = merged[merged.length - 1];
        if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
        else merged.push(range.slice());
    });
    var escape = function (value) { return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
    var result = '', end = 0;
    merged.forEach(function (range) {
        result += escape(text.slice(end, range[0])) + "<span class='highlightedText'>" + escape(text.slice(range[0], range[1])) + '</span>';
        end = range[1];
    });
    return result + escape(text.slice(end));
}

function excludedBy(rules, scope, text) {
    return rules.some(function (rule) {
        if (rule.scope !== scope) return false;
        rule.pattern.lastIndex = 0;
        return rule.pattern.test(text);
    });
}

function getTrueKeys(input) {
    const trueKeys = [];

    for (const key in input) {
        if (input.hasOwnProperty(key) && input[key] === true) {
            trueKeys.push(key);
        }
    }

    return trueKeys;
}

function mapToTrueObject(keys) {
    const result = {};

    keys.forEach(key => {
        result[key] = true;
    });

    return result;
}

function highlight(str, str_to_highlight) {
    return str.replace(str_to_highlight, '<b class="highlightedText">' + str_to_highlight + '</b>');
}

function surah_name(id) {
    return all_suwar[id].title;
}

export {
    ANYWHERE_BREAK, SAME_AYAH,
    all_ayat, all_suwar, QuranQueryBuilder, QuranSearchBlocks, QuranSearchLink, QuranResults,
    FATHATAN, DAMMATAN, KASRATAN, FATHA, DAMMA, KASRA, SHADDA, SUKUN,
    ANY_SINGLE_LETTER, quran_symbols, any_word_letter, alharakat_mufradah,
    alharakat_tanween, numbers, arabic_numbers, alharakat_other, kul_alharakat,
    huroof, special_huroof, ahrof_alela, ahrof_hamzah, kul_huroof,
    kul_huroof_pattern, huroof_wa_harakat, regex_flags, arabic_to_english_number,
    optionalChars, removeHarakatOfLastHarf, addAfterEachLetter, getRegexPatternForString,
    uniqueItems, valueShouldBeArray, countByAttributes, replaceRange, highlight,
    highlightText, highlightRanges, excludedBy, getTrueKeys, mapToTrueObject, surah_name,
};
