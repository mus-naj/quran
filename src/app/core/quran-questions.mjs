import { toLatin } from './numerals.mjs';

// Match the written Quran text on complete Arabic words, preserving supplied vowel marks.
var QuranQuestionForms = (function () {
    'use strict';

    var vowels = /[\u064B-\u0652\u0670]/u;
    var wordPattern =
        /(?:[\u0621-\u063A\u0641-\u064A\u0671][\u064B-\u0652\u0670]*)+/gu;
    var letterPattern =
        /([\u0621-\u063A\u0641-\u064A\u0671])([\u064B-\u0652\u0670]*)/gu;

    function tokenize(text) {
        return (
            text.normalize('NFKC').replace(/ـ/gu, '').match(wordPattern) || []
        ).map(function (raw) {
            var letters = Array.from(
                raw.matchAll(letterPattern),
                function (match) {
                    return {
                        letter: match[1] === 'ٱ' ? 'ا' : match[1],
                        marks: match[2],
                    };
                },
            );
            return { raw: raw, letters: letters, marked: vowels.test(raw) };
        });
    }

    function sameLetters(requested, source, offset) {
        if (source.length - offset !== requested.length) return false;
        return requested.every(function (letter, index) {
            var actual = source[index + offset];
            return (
                letter.letter === actual.letter &&
                Array.from(letter.marks).every(function (mark) {
                    return actual.marks.includes(mark);
                })
            );
        });
    }

    function matchWord(request, source, loose) {
        var expected = request.letters;
        var actual = source.letters;
        if (sameLetters(expected, actual, 0)) return true;
        if (!loose || expected.length < 3) return false;

        // Only natural-language lookup ignores a written article or attached particle.
        // Explicitly marked letters on the requested word are never ignored.
        var offset = actual.length - expected.length;
        if (offset > 0 && offset <= 4) {
            var prefix = actual
                .slice(0, offset)
                .map(function (letter) {
                    return letter.letter;
                })
                .join('');
            if (
                /^(?:[وف][بكل]?|[بكل]|[وف]?[بك]?ال|[وف]?لل)$/u.test(prefix) &&
                sameLetters(expected, actual, offset)
            )
                return true;
        }
        if (
            expected.length >= 4 &&
            !expected[0].marks &&
            /^[وفبكل]$/u.test(expected[0].letter) &&
            sameLetters(expected.slice(1), actual, 0)
        )
            return true;
        if (
            !request.marked &&
            expected.length > 4 &&
            expected[0].letter === 'ا' &&
            expected[1].letter === 'ل'
        )
            return sameLetters(expected.slice(2), actual, 0);
        return false;
    }

    function occurrences(requested, words, loose) {
        if (!requested.length) return 0;
        var count = 0;
        for (var start = 0; start <= words.length - requested.length; start++) {
            if (
                requested.every(function (word, index) {
                    return matchWord(
                        word,
                        words[start + index],
                        loose && index === 0,
                    );
                })
            )
                count++;
        }
        return count;
    }

    function quoted(text) {
        var pairs = { '«': '»', '‹': '›', '“': '”', '"': '"' };
        var delimiters = /[«»‹›“”"]/u;
        var phrases = [];
        var outside = '';
        for (var i = 0; i < text.length; i++) {
            var char = text[i];
            if (!delimiters.test(char)) {
                outside += char;
                continue;
            }
            var end = pairs[char];
            var close = end ? text.indexOf(end, i + 1) : -1;
            if (close < 0) return { invalid: true };
            var phrase = text.slice(i + 1, close).trim();
            if (!phrase || delimiters.test(phrase) || !tokenize(phrase).length)
                return { invalid: true };
            phrases.push(phrase);
            outside += ' ';
            i = close;
        }
        return { phrases: phrases, outside: outside };
    }

    function constraints(question, meaningful) {
        var parsed = quoted(question);
        if (parsed.invalid) return parsed;
        var terms = tokenize(parsed.outside).filter(function (word) {
            return word.marked && meaningful(word.raw);
        });
        var literal = parsed.phrases.map(tokenize);
        return {
            active: terms.length > 0 || literal.length > 0,
            terms: terms,
            phrases: parsed.phrases,
            evidence: terms.map(function (word) {
                return word.raw;
            }),
            matches: function (words) {
                return (
                    terms.every(function (term) {
                        return words.some(function (word) {
                            return matchWord(term, word, true);
                        });
                    }) &&
                    literal.every(function (phrase) {
                        return occurrences(phrase, words, false) > 0;
                    })
                );
            },
        };
    }

    return {
        tokenize: tokenize,
        occurrences: occurrences,
        quoted: quoted,
        constraints: constraints,
    };
})();

// Answers whose claims can be derived from the bundled text and its numbering.
var QuranExtractive = (function () {
    'use strict';

    var commands = [
        [
            'locations',
            /^(?:(?:اين|في اي (?:سوره|ايه|موضع)) (?:وردت?|ذكرت?|جاءت?|توجد)(?: (?:كلمه|عباره|لفظ|اسم))?|ما مواضع (?:كلمه|عباره|لفظ|اسم))$/,
        ],
        [
            'verse-count',
            /^(?:في كم ايه (?:وردت?|ذكرت?|جاءت?)|(?:ما|كم) عدد الايات التي (?:وردت?|ذكرت?|جاءت?) فيها)(?: (?:كلمه|عباره|لفظ|اسم))?$/,
        ],
        [
            'occurrence-count',
            /^(?:كم مره (?:وردت?|ذكرت?|جاءت?|تكررت?)|كم تكررت?|(?:ما|كم) عدد مرات (?:ورود|ذكر|تكرار))(?: (?:كلمه|عباره|لفظ|اسم))?$/,
        ],
        ['speaker', /^من (?:القائل|قال|قالت)(?: (?:هذه العباره|هذا القول))?$/],
    ];
    var quotation = /«([^«»]+)»|‹([^‹›]+)›|“([^“”]+)”|"([^"]+)"/gu;
    var hasQuotationMark = /[«»‹›“”"]/u;
    var arabicWord = /[\u0621-\u063a\u0640-\u065f\u0670\u0671\u06d6-\u06ed]+/gu;
    var vocalized = /[\u064b-\u065f\u0670]/u;
    var speakers = [
        'الله',
        'إبراهيم',
        'موسى',
        'يوسف',
        'يعقوب',
        'إسحاق',
        'إسماعيل',
        'نوح',
        'هود',
        'صالح',
        'لوط',
        'شعيب',
        'أيوب',
        'يونس',
        'زكريا',
        'يحيى',
        'عيسى ابن مريم',
        'عيسى',
        'مريم',
        'فرعون',
        'هامان',
        'قارون',
        'إبليس',
        'امرأة فرعون',
        'امرأة العزيز',
        'الأعراب',
        'الملائكة',
    ];
    var speechVerb = /^(?:[وف])?قال(?:ت)?$/;
    var evidenceLimit = 12;

    function fold(text) {
        return toLatin(text.normalize('NFKC'))
            .replace(/[\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/gu, '')
            .replace(/[أإآٱ]/gu, 'ا')
            .replace(/ى/gu, 'ي')
            .replace(/ة/gu, 'ه')
            .replace(/[^\u0621-\u063a\u0641-\u064a0-9]+/gu, ' ')
            .trim();
    }

    var speakerNames = speakers.map(function (name) {
        return { name: name, words: fold(name).split(' ') };
    });

    function marker(text) {
        var key = fold(text);
        var rule = commands.find(function (command) {
            return command[1].test(key);
        });
        return rule && rule[0];
    }

    function splitScope(target) {
        // Quoted text is never interpreted as a scope. For bare text, use the
        // first explicit corpus/surah qualifier and retain it for validation.
        var words = Array.from(target.matchAll(arabicWord));
        for (var i = 0; i < words.length - 1; i++) {
            if (!/^(?:في|من)$/u.test(fold(words[i][0]))) continue;
            if (!/^(?:سوره|القران)$/u.test(fold(words[i + 1][0]))) continue;
            var offset = words[i].index;
            return {
                literal: target.slice(0, offset),
                scope: target.slice(offset),
            };
        }
        return { literal: target, scope: '' };
    }

    function parse(question) {
        var text = question
            .trim()
            .replace(/[؟?!.]+$/u, '')
            .trim();
        var quoted = Array.from(text.matchAll(quotation));
        if (quoted.length) {
            var match = quoted[0];
            var prefix = text.slice(0, match.index);
            var kind = marker(prefix);
            if (kind)
                return {
                    kind: kind,
                    literal: (
                        match[1] ||
                        match[2] ||
                        match[3] ||
                        match[4]
                    ).trim(),
                    quoted: true,
                    scope: text.slice(match.index + match[0].length).trim(),
                    malformed:
                        quoted.length !== 1 ||
                        hasQuotationMark.test(prefix) ||
                        hasQuotationMark.test(
                            text.slice(match.index + match[0].length),
                        ),
                };
        }

        // Prefix matching uses normalized words while the original slice,
        // including each explicitly typed vowel mark, goes to the matcher.
        var words = Array.from(text.matchAll(arabicWord));
        for (var end = Math.min(words.length, 9); end > 0; end--) {
            var offset = words[end - 1].index + words[end - 1][0].length;
            var mode = marker(text.slice(0, offset));
            if (!mode) continue;
            var tail = text
                .slice(offset)
                .replace(/^\s*[:：]\s*/u, '')
                .trim();
            var split = splitScope(tail);
            return {
                kind: mode,
                literal: split.literal.trim(),
                quoted: false,
                scope: split.scope,
                malformed: hasQuotationMark.test(tail) || /[؟?!؛;]/u.test(tail),
            };
        }
        return null;
    }

    function attribution(verses, literal) {
        var phrase = fold(literal).split(' ');
        if (
            phrase.length < 2 ||
            phrase.some(function (word) {
                return /^(?:[وف])?(?:قال(?:ت|وا)?|قيل|قل|يقول(?:ون)?)$/u.test(
                    word,
                );
            })
        )
            return null;
        var attributed = new Set();
        for (var verse of verses) {
            var words = fold(verse.text).split(' ');
            var found = 0;
            for (
                var index = 0;
                index <= words.length - phrase.length;
                index++
            ) {
                if (
                    !phrase.every(function (word, position) {
                        return words[index + position] === word;
                    })
                )
                    continue;
                found++;
                var speaker = speakerNames.find(function (entry) {
                    var start = index - entry.words.length;
                    return (
                        start > 0 &&
                        speechVerb.test(words[start - 1]) &&
                        entry.words.every(function (word, position) {
                            return words[start + position] === word;
                        })
                    );
                });
                if (!speaker) return null;
                attributed.add(speaker.name);
            }
            if (
                !found ||
                (Number.isInteger(verse.occurrences) &&
                    found !== verse.occurrences)
            )
                return null;
        }
        return attributed.size === 1 ? attributed.values().next().value : null;
    }

    function answer(question, text, verses, constraint, scope) {
        return {
            kind: 'extractive',
            question: question,
            constraint: constraint,
            scope: scope,
            points: [{ text: text, verses: verses.slice(0, evidenceLimit) }],
        };
    }

    function clarify(message, constraint, scope) {
        return {
            clarification: message,
            constraint: constraint,
            scope: scope,
            blockCandidates: true,
        };
    }

    function create(ayat, suwar, corpus, findPhrase) {
        var byNumber = new Map();
        var byName = new Map();
        var refsBySurah = new Map();
        suwar.forEach(function (surah) {
            byNumber.set(surah.order, surah);
            var name = fold(surah.title);
            byName.set(name, surah);
            var withoutArticle = name.replace(/^ال(?=\S)/u, '');
            if (!byName.has(withoutArticle)) byName.set(withoutArticle, surah);
        });
        ayat.forEach(function (ayah) {
            if (!refsBySurah.has(ayah.sura_id))
                refsBySurah.set(ayah.sura_id, []);
            refsBySurah.get(ayah.sura_id).push(ayah.verse_id);
        });
        refsBySurah.forEach(function (refs) {
            refs.sort(function (a, b) {
                return a - b;
            });
        });

        function identifySurah(segment) {
            var name = segment.replace(/^(?:رقم )/u, '');
            return /^\d{1,3}$/.test(name)
                ? byNumber.get(Number(name))
                : byName.get(name);
        }

        function scopeName(segment) {
            var normalized = fold(segment);
            if (
                !normalized ||
                /^(?:في|من) القران(?: الكريم)?$/u.test(normalized)
            )
                return null;
            var scoped = normalized.match(/^(?:في|من) سوره (.+)$/u);
            return (scoped && identifySurah(scoped[1])) || false;
        }

        function surahAnswer(question) {
            var normalized = fold(question).replace(
                / في القران(?: الكريم)?$/u,
                '',
            );
            var match = normalized.match(
                /^(?:كم (?:عدد )?(?:ايات|ايه)(?: في)?|ما عدد ايات) سوره(?: (.+))?$/u,
            );
            if (!match) return null;
            var surah = match[1] && identifySurah(match[1]);
            if (!surah)
                return clarify(
                    'اكتب اسم السورة أو رقمها لحساب آياتها المرقمة.',
                );
            var refs = refsBySurah.get(surah.order);
            if (!refs || !refs.length) return null;
            var last = corpus.verse(surah.order + ':' + refs[refs.length - 1]);
            return answer(
                question,
                'عدد الآيات المرقمة في سورة ' +
                    surah.title +
                    ' في المصحف المعروض هو ' +
                    refs.length +
                    '.',
                last ? [last] : [],
                undefined,
                surah.title,
            );
        }

        function phraseAnswer(question, parsed) {
            var literal = parsed.literal;
            var words = literal.match(arabicWord) || [];
            if (
                parsed.malformed ||
                !words.length ||
                words.length > (parsed.quoted ? 30 : 9) ||
                /[^\u0621-\u063a\u0640-\u065f\u0670\u0671\u06d6-\u06ed\s،]/u.test(
                    literal,
                )
            ) {
                return clarify(
                    'اكتب الكلمة أو العبارة المطلوبة بين علامتي تنصيص، مثل «إن مع العسر يسرًا».',
                );
            }
            var surah = scopeName(parsed.scope);
            if (surah === false)
                return clarify(
                    'حدّد نطاق السؤال باسم السورة أو رقمها بعد العبارة، أو ابحث في القرآن كله.',
                    literal,
                );

            var verses = findPhrase(literal, {
                loose:
                    parsed.kind === 'locations' &&
                    !parsed.quoted &&
                    !vocalized.test(literal),
            });
            if (surah)
                verses = verses.filter(function (verse) {
                    return verse.ref.startsWith(surah.order + ':');
                });
            var selectedSurah = surah && surah.title;
            if (!verses.length)
                return clarify(
                    'لم أجد النص المطلوب' +
                        (surah ? ' في سورة ' + surah.title : '') +
                        '. تحقّق من صياغته أو من الحركات التي حدّدتها.',
                    literal,
                    selectedSurah,
                );

            var scope = surah
                ? ' في سورة ' + surah.title
                : ' في المصحف المعروض';
            var more =
                verses.length > evidenceLimit
                    ? ' تظهر أول ' + evidenceLimit + ' آية مطابقة أدناه.'
                    : '';
            if (parsed.kind === 'speaker') {
                var speaker = attribution(verses, literal);
                if (!speaker)
                    return clarify(
                        'وجدت النص، لكن لا أستطيع تحديد قائل واحد مسمّى صراحة قبل العبارة في كل موضع مطابق.',
                        literal,
                        selectedSurah,
                    );
                return answer(
                    question,
                    'القائل المذكور صراحةً قبل العبارة هو ' +
                        speaker +
                        '.' +
                        more,
                    verses,
                    literal,
                    selectedSurah,
                );
            }
            if (parsed.kind === 'occurrence-count') {
                if (
                    !verses.every(function (verse) {
                        return (
                            Number.isSafeInteger(verse.occurrences) &&
                            verse.occurrences > 0
                        );
                    })
                )
                    return clarify(
                        'تعذّر حساب عدد مرات ورود هذه العبارة.',
                        literal,
                        selectedSurah,
                    );
                var count = verses.reduce(function (sum, verse) {
                    return sum + verse.occurrences;
                }, 0);
                return answer(
                    question,
                    'عدد مرات ورود النص المطابق' +
                        scope +
                        ' هو ' +
                        count +
                        '، وعدد الآيات المطابقة هو ' +
                        verses.length +
                        '.' +
                        more,
                    verses,
                    literal,
                    selectedSurah,
                );
            }
            if (parsed.kind === 'locations' && verses.length === 1) {
                var ref = verses[0].ref.split(':');
                var title = byNumber.get(Number(ref[0])).title;
                return answer(
                    question,
                    'وردت المطابقة في سورة ' +
                        title +
                        '، الآية ' +
                        ref[1] +
                        '.',
                    verses,
                    literal,
                    selectedSurah,
                );
            }
            return answer(
                question,
                'عدد الآيات المطابقة' +
                    scope +
                    ' هو ' +
                    verses.length +
                    '.' +
                    more,
                verses,
                literal,
                selectedSurah,
            );
        }

        return {
            answer: function (question) {
                if (typeof question !== 'string' || question.length > 320)
                    return null;
                var metadata = surahAnswer(question);
                if (metadata) return metadata;
                var parsed = parse(question);
                return parsed ? phraseAnswer(question, parsed) : null;
            },
        };
    }

    return { create: create };
})();

// The catalog contains answer points and references. Only the bundled corpus supplies verse text.
var QuranQuestions = (function () {
    'use strict';

    var stopWords = new Set(
        [
            'ما ماذا هل كيف متي اين من عن علي الي في او و ثم ان كان كانت هو هي هم هن ذلك هذه هذا',
            'الذي التي الذين يقول تقول قال ذكر ذكرت يذكر تذكر ورد وردت ذكرها ايات ايه قران الكريم الله تعالي',
            'بخصوص حول اريد اعطيني اشرح تحدث حدثني لي لنا حكم عدد كم بين بعد قبل عند لم لا كل يا به بها فيه فيها',
            'وهل فان بما مما كما الا سوره قول كلام كيفيه دليل دلائل امثله مثال مع جاء جاءت نص فضلك سمحت',
            'كلمه لفظ عباره ابحث اجد توجد يوجد ترد وردت يظهر تظهر',
        ]
            .join(' ')
            .split(' '),
    );

    function normalize(text) {
        return toLatin(text.normalize('NFKC'))
            .replace(
                /[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/g,
                '',
            )
            .replace(/[أإآٱ]/g, 'ا')
            .replace(/ى/g, 'ي')
            .replace(/ة/g, 'ه')
            .replace(/[^\u0621-\u063a\u0641-\u064a0-9]+/g, ' ')
            .trim();
    }

    // Light prefix normalization for retrieval. The displayed text always comes from the corpus.
    function wordKey(word) {
        if (word.length >= 5)
            word = word.replace(/^(?:وال|فال|بال|كال|لل|ال)(?=.{3})/, '');
        return word;
    }

    function keywords(text) {
        return normalize(text)
            .split(' ')
            .filter(function (word) {
                return !stopWords.has(word);
            })
            .map(wordKey)
            .filter(function (word) {
                return word.length >= 2 && !stopWords.has(word);
            });
    }

    function comparable(text) {
        return normalize(text)
            .replace(/^(?:لو سمحت |من فضلك |اريد ان اعرف )/, '')
            .replace(
                / (?:من فضلك|لو سمحت|في القران(?: الكريم)?|بحسب القران(?: الكريم)?)$/,
                '',
            );
    }

    function constraints(question) {
        return QuranQuestionForms.constraints(question, function (word) {
            return keywords(word).length > 0;
        });
    }

    function createCorpus(ayat, suwar) {
        var names = new Map();
        var verses = new Map();
        var postings = new Map();
        var forms = new Map();
        var indexedLength = 0;

        suwar.forEach(function (surah) {
            var name = normalize(surah.title);
            names.set(name, surah.order);
            names.set(name.replace(/^ال/, ''), surah.order);
        });

        ayat.forEach(function (ayah) {
            var ref = ayah.sura_id + ':' + ayah.verse_id;
            var text = ayah.text.trim();
            forms.set(ref, QuranQuestionForms.tokenize(text));
            var words = keywords(text);
            var frequencies = new Map();
            words.forEach(function (word) {
                frequencies.set(word, (frequencies.get(word) || 0) + 1);
            });
            frequencies.forEach(function (count, word) {
                if (!postings.has(word)) postings.set(word, []);
                postings
                    .get(word)
                    .push({ ref: ref, count: count, length: words.length });
            });
            indexedLength += words.length;
            verses.set(ref, {
                ref: ref,
                text: text,
                label:
                    'سورة ' +
                    suwar[ayah.sura_id - 1].title +
                    ' · الآية ' +
                    ayah.verse_id,
                href: '#!/surah?id=' + ayah.sura_id + '#ayah-' + ayah.verse_id,
            });
        });

        function reference(question) {
            var direct = toLatin(question)
                .trim()
                .match(
                    /^(\d{1,3})\s*[:：]\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?$/,
                );
            var surah, start, end;
            if (direct) {
                surah = Number(direct[1]);
                start = Number(direct[2]);
                end = direct[3] ? Number(direct[3]) : start;
            } else {
                var named = normalize(question).match(
                    /^(?:(?:اقرا|اعرض|ما نص|ما هي|ماذا تقول) )?(?:الايه|ايه)(?: رقم)? (\d{1,3}) (?:من |في )(?:سوره )?(.+)$/,
                );
                if (!named || !names.has(named[2])) return null;
                surah = names.get(named[2]);
                start = end = Number(named[1]);
            }
            if (
                end < start ||
                end - start >= 20 ||
                !verses.has(surah + ':' + start) ||
                !verses.has(surah + ':' + end)
            )
                return [];
            var result = [];
            for (var n = start; n <= end; n++)
                result.push(verses.get(surah + ':' + n));
            return result;
        }

        function matchingRefs(scope) {
            if (!scope.active) return null;
            return new Set(
                Array.from(forms)
                    .filter(function (entry) {
                        return scope.matches(entry[1]);
                    })
                    .map(function (entry) {
                        return entry[0];
                    }),
            );
        }

        function findPhrase(phrase, options) {
            var requested = QuranQuestionForms.tokenize(phrase);
            var results = [];
            forms.forEach(function (words, ref) {
                var count = QuranQuestionForms.occurrences(
                    requested,
                    words,
                    options && options.loose,
                );
                if (count)
                    results.push(
                        Object.assign({ occurrences: count }, verses.get(ref)),
                    );
            });
            return results;
        }

        function search(question, matching, relaxed) {
            if (matching === undefined) {
                var scope = constraints(question);
                if (scope.invalid || scope.phrases.length > 1) return [];
                matching = matchingRefs(scope);
            }
            var terms = Array.from(new Set(keywords(question))).slice(0, 25);
            var matches = new Map();
            var averageLength = indexedLength / verses.size;
            terms.forEach(function (term) {
                var entries = postings.get(term) || [];
                if (!entries.length) return;
                var weight = Math.log(
                    1 +
                        (verses.size - entries.length + 0.5) /
                            (entries.length + 0.5),
                );
                entries.forEach(function (entry) {
                    if (matching && !matching.has(entry.ref)) return;
                    var ranking = matches.get(entry.ref) || {
                        score: 0,
                        terms: 0,
                    };
                    var lengthFactor =
                        1.2 * (0.25 + (0.75 * entry.length) / averageLength);
                    ranking.score +=
                        (weight * (entry.count * 2.2)) /
                        (entry.count + lengthFactor);
                    ranking.terms++;
                    matches.set(entry.ref, ranking);
                });
            });
            var required = relaxed
                ? 1
                : Math.max(1, Math.ceil(terms.length / 2));
            return Array.from(matches)
                .filter(function (candidate) {
                    return candidate[1].terms >= required;
                })
                .sort(function (left, right) {
                    return right[1].score - left[1].score;
                })
                .slice(0, 36)
                .map(function (candidate) {
                    return verses.get(candidate[0]);
                });
        }

        return {
            verse: function (ref) {
                return verses.get(ref);
            },
            reference: reference,
            search: search,
            matchingRefs: matchingRefs,
            findPhrase: findPhrase,
            matches: function (verse, scope) {
                return scope.matches(forms.get(verse.ref));
            },
        };
    }

    function createCatalog(data, corpus) {
        if (data.version !== 1 || !Array.isArray(data.topics))
            throw new Error('Invalid question catalog');
        var aliases = new Map();
        var ids = new Set();
        var phraseIndex = [];
        var topics = data.topics.map(function (topic) {
            if (
                !topic.id ||
                ids.has(topic.id) ||
                !topic.question ||
                !Array.isArray(topic.aliases) ||
                !Array.isArray(topic.points) ||
                !topic.points.length
            )
                throw new Error('Invalid question topic');
            ids.add(topic.id);
            var phrases = [topic.question].concat(topic.aliases);
            var entry = {
                id: topic.id,
                question: topic.question,
                filterText: normalize(phrases.join(' ')),
                phraseForms: phrases.map(QuranQuestionForms.tokenize),
                points: topic.points.map(function (point) {
                    if (
                        !point.text ||
                        !Array.isArray(point.refs) ||
                        !point.refs.length
                    )
                        throw new Error('Missing verse evidence');
                    var verses = point.refs.map(corpus.verse);
                    if (
                        verses.some(function (verse) {
                            return !verse;
                        })
                    )
                        throw new Error('Unknown verse reference');
                    return { text: point.text, verses: verses };
                }),
            };
            phrases.forEach(function (phrase) {
                var key = comparable(phrase);
                if (!key || (aliases.has(key) && aliases.get(key) !== entry))
                    throw new Error('Ambiguous question alias: ' + phrase);
                aliases.set(key, entry);
                phraseIndex.push({
                    topic: entry,
                    words: new Set(keywords(phrase)),
                });
            });
            return entry;
        });

        function supports(entry, scope) {
            if (!scope.active) return true;
            if (!scope.phrases.length && entry.phraseForms.some(scope.matches))
                return true;
            return entry.points.some(function (point) {
                return point.verses.some(function (verse) {
                    return corpus.matches(verse, scope);
                });
            });
        }

        function related(question, scope) {
            scope = scope || constraints(question);
            if (scope.invalid || scope.phrases.length > 1) return [];
            var words = Array.from(new Set(keywords(question)));
            var scores = new Map();
            phraseIndex.forEach(function (entry) {
                var shared = words.filter(function (word) {
                    return entry.words.has(word);
                }).length;
                if (!shared) return;
                var score =
                    (shared * shared) / (words.length * entry.words.size);
                if (score >= 0.16 && score > (scores.get(entry.topic) || 0))
                    scores.set(entry.topic, score);
            });
            return Array.from(scores)
                .sort(function (left, right) {
                    return right[1] - left[1];
                })
                .map(function (match) {
                    return match[0];
                })
                .filter(function (entry) {
                    return supports(entry, scope);
                })
                .slice(0, 3);
        }

        return {
            topics: topics,
            answer: function (question, scope) {
                scope = scope || constraints(question);
                var entry = aliases.get(comparable(question));
                return entry &&
                    !scope.invalid &&
                    scope.phrases.length <= 1 &&
                    supports(entry, scope)
                    ? entry
                    : null;
            },
            related: related,
        };
    }

    return {
        normalize: normalize,
        createCorpus: createCorpus,
        createCatalog: createCatalog,
        constraints: constraints,
    };
})();


export { QuranQuestionForms, QuranExtractive, QuranQuestions };
