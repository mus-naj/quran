import { all_ayat, all_suwar } from '../../generated/corpus.mjs';
import { QuranQueryBuilder } from '../../generated/query-builder.mjs';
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

    var ignored_chars = '\uE002\uE003\uE004\uE006\uE010\uE011\uE012\uE013\uE014\uE015\uE016\uE017\uE018\uE019\uE01A:<>!{}+-.(|)[]*?؟$^ ْ' + numbers + kul_alharakat;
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

function getRegexPatternForString(text, config) {
    // Digits of other scripts act like 0-9. Bare Arabic digits keep their own handling below.
    text = text.replace(/\{[\p{Nd},]+\}/gu, toLatin)
        .replace(/(?![٠-٩])\p{Nd}/gu, toLatin);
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

    // use ".." to match any number of words
    text = text.replace(/(^|\s)\.\.(\s|$)/g, " .(?: .)*? ");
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

    // set SHADDA and Harakah in the proper order
    text = text.replace(SHADDA + FATHA, FATHA + SHADDA);
    text = text.replace(SHADDA + KASRA, KASRA + SHADDA);
    text = text.replace(SHADDA + DAMMA, DAMMA + SHADDA);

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
var QuranSearchLink = {
    compact: function (params) {
        var compact = Object.assign({}, params);
        try {
            var blocks = QuranQueryBuilder.normalise(JSON.parse(params.qb));
            if (QuranQueryBuilder.compile(blocks).query === params.s) {
                compact.qb = JSON.stringify(blocks.map(function (block) {
                    var defaults = QuranQueryBuilder.create(block.type), result = {type: block.type};
                    Object.keys(defaults).forEach(function (key) {
                        if (key !== 'type' && JSON.stringify(block[key]) !== JSON.stringify(defaults[key])) result[key] = block[key];
                    });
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
    encode: function (params) {
        params = QuranSearchLink.compact(params);
        var bytes = encodeURIComponent(JSON.stringify(params)).replace(/%([0-9A-F]{2})/g, function (_, hex) {
            return String.fromCharCode(parseInt(hex, 16));
        });
        return 'v1.' + btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    parameters: function (raw) {
        if (typeof raw.q !== 'string' || !/^v1\.[A-Za-z0-9_-]+$/.test(raw.q)) return raw;
        try {
            var bytes = atob(raw.q.slice(3).replace(/-/g, '+').replace(/_/g, '/'));
            var decoded = JSON.parse(decodeURIComponent(Array.from(bytes).map(function (byte) {
                return '%' + byte.charCodeAt(0).toString(16).padStart(2, '0');
            }).join('')));
            if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return raw;
            if (typeof decoded.qb === 'string') {
                try {
                    var blocks = JSON.parse(decoded.qb);
                    if (Array.isArray(blocks)) decoded.qb = JSON.stringify(QuranQueryBuilder.normalise(blocks));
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
            return [suwar[ayah.sura_id - 1].title, ayah.sura_id, ayah.verse_id, ayah.text.trim(), item.groups.join('، '), base + '#!/surah?id=' + ayah.sura_id + '#ayah-' + ayah.verse_id];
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
    all_ayat, all_suwar, QuranQueryBuilder, QuranSearchLink, QuranResults,
    FATHATAN, DAMMATAN, KASRATAN, FATHA, DAMMA, KASRA, SHADDA, SUKUN,
    ANY_SINGLE_LETTER, quran_symbols, any_word_letter, alharakat_mufradah,
    alharakat_tanween, numbers, arabic_numbers, alharakat_other, kul_alharakat,
    huroof, special_huroof, ahrof_alela, ahrof_hamzah, kul_huroof,
    kul_huroof_pattern, huroof_wa_harakat, regex_flags, arabic_to_english_number,
    optionalChars, removeHarakatOfLastHarf, addAfterEachLetter, getRegexPatternForString,
    uniqueItems, valueShouldBeArray, countByAttributes, replaceRange, highlight,
    highlightText, highlightRanges, excludedBy, getTrueKeys, mapToTrueObject, surah_name,
};
