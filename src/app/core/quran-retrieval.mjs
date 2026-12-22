import { toLatin } from './numerals.mjs';

// Keyword rankings, everyday-to-Quranic wording and rank fusion behind search by meaning.
// Direct answers and exact word matches stay in quran-questions.mjs.
var QuranRetrieval = (function () {
    'use strict';

    var stopWords = new Set(
        [
            'ما ماذا هل كيف متي اين من عن علي الي في او و ثم ان كان كانت هو هي هم هن ذلك هذه هذا',
            'الذي التي الذين يقول تقول قال ذكر ذكرت يذكر تذكر ورد وردت ذكرها ايات ايه قران الكريم الله تعالي',
            'بخصوص حول اريد اعطيني اشرح تحدث حدثني لي لنا حكم عدد كم بين بعد قبل عند لم لا كل يا به بها فيه فيها',
            'وهل فان بما مما كما الا سوره قول كلام كيفيه دليل دلائل امثله مثال مع جاء جاءت نص فضلك سمحت',
            'قصه معني يجوز يجب حدث يحدث افعل يفعل نفعل هناك عليه علينا الذي',
        ]
            .join(' ')
            .split(' '),
    );

    // Everyday words that the Quran usually expresses with other vocabulary. 'a: b' adds the
    // Quranic words b to a question with a lower weight. 'a = b' replaces a, for words whose
    // everyday meaning differs from their usual Quranic sense. Retrieval only.
    var conceptList = [
        'القمار: الميسر',
        'السرقة السارق السرقه: السارق والسارقة',
        'الكذب: افترى الكذب كذبوا',
        'الرشوة: تدلوا بها إلى الحكام',
        'الزواج تزوج يتزوج تتزوج الزوج: نكاح تنكحوا أزواجا',
        'الطلاق المطلقة يطلق: طلقتم المطلقات طلقها',
        'العدة: يتربصن عدتهن',
        'الحجاب: جلابيبهن بخمرهن زينتهن',
        'الصوم الصيام: الصيام صوموا',
        'الوضوء: فاغسلوا وجوهكم وامسحوا',
        'التيمم: فتيمموا صعيدا',
        'الجنابة: جنبا فاطهروا',
        'الصدقة التبرع: الصدقات أنفقوا',
        'الإنفاق: أنفقوا ينفقون',
        'الجنة: جنات الفردوس عدن النعيم',
        'النار: جهنم السعير الجحيم',
        'جهنم: النار السعير',
        'القيامة: الساعة الآخرة البعث',
        'الآخرة: القيامة الساعة',
        'الموت يموت: الموت توفته',
        'الشيطان: إبليس',
        'إبليس: الشيطان',
        'الحسد: حاسد يحسدون',
        'الغيبة: يغتب',
        'النميمة: هماز بنميم',
        'الكبر التكبر الغرور: المستكبرين مختال فخور',
        'الصبر: الصابرين اصبروا',
        'الشكر: الشاكرين اشكروا',
        'التوبة: توبوا تاب يتوب',
        'الاستغفار: استغفروا',
        'الدعاء: ادعوني دعوة',
        'الرزق: يرزق الرزاق',
        'الأولاد الأبناء: أولادكم بنين',
        'الوالدين الأبوين: بالوالدين والديه',
        'الأم: أمه والدته',
        'الأب: أبيه أباه',
        'اليتيم الأيتام: اليتامى',
        'الفقير الفقراء: الفقراء المساكين',
        'المسكين: المساكين مسكينا',
        'العدل: القسط بالعدل',
        'الظلم: الظالمين ظلموا',
        'الانتحار: تقتلوا أنفسكم',
        'الزنا: الزانية الزاني الفاحشة',
        'الشذوذ: الفاحشة شهوة الرجال',
        'الحرب: القتال قاتلوا',
        'الجهاد: جاهدوا',
        'الصلح السلام: السلم أصلحوا',
        'القرآن: الكتاب الذكر',
        'الرسول النبي محمد: الرسول النبي',
        'عيسى: المسيح ابن مريم',
        'المسيح: عيسى ابن مريم',
        'المطر: الماء الغيث',
        'الحيوانات الحيوان: دابة الأنعام',
        'الكون: السماوات والأرض',
        'الجنين: نطفة علقة مضغة',
        'الرضاعة الرضاع: يرضعن الرضاعة',
        'الحزن: تحزن الحزن',
        'الخوف: خوف تخافوا',
        'القلق الهم الضيق: ضاق صدرك الحزن',
        'الاكتئاب: تحزن ضيق',
        'الطمأنينة: تطمئن السكينة',
        'الأمل: تقنطوا تيأسوا',
        'اليأس: تيأسوا يقنط',
        'القدر: قدر كتاب مصيبة',
        'الصدق: الصادقين',
        'الأمانة: الأمانات',
        'الوعد العهد: العهد أوفوا',
        'التجارة البيع: البيع تجارة',
        'القرض: يقرض قرضا',
        'الميراث الإرث: يوصيكم نصيب ترك',
        'النوم: منامكم النوم',
        'الحلم الرؤيا: الرؤيا',
        'الطعام الأكل: كلوا طعام',
        'الملابس الثياب: لباس زينتكم ثيابك',
        'النظافة الطهارة: المتطهرين تطهيرا',
        'الحيض: المحيض',
        'الأخلاق: خلق عظيم',
        'الأصدقاء الصداقة: خليل أولياء',
        'المرأة: النساء المؤمنات',
        'الكعبة: البيت الحرام',
        'مكة: بكة البلد الأمين',
        'القدس: المسجد الأقصى',
        'الهجرة: هاجروا',
        'الكفار: الكافرين كفروا',
        'اليهود: بني إسرائيل',
        'العقوبة العقاب: جزاء عذاب',
        'الثواب: أجر جزاء',
        'حرام محرم محرمة = حرم حرمت',
        'حلال = أحل أحلت',
        'الغضب: الغيظ الكاظمين',
        'المسامحة التسامح العفو: اعفوا اصفحوا يعفو',
        'السب الشتم: تسبوا',
        'السخرية: يسخر',
        'التجسس: تجسسوا',
        'الشورى: شورى',
        'الفقر: إملاق',
        'الإسراف: تسرفوا المسرفين',
        'البخل: يبخلون',
        'الكرم: أنفقوا',
    ];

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

    // Light stemming for retrieval only. The displayed text always comes from the corpus.
    // Strips common attached prefixes and suffixes while keeping at least three letters.
    function wordKey(word) {
        if (word.length >= 5)
            word = word.replace(/^(?:وال|فال|بال|كال|لل|ال)(?=.{3})/, '');
        else if (word.length === 4)
            word = word.replace(/^ال(?=..)/, '');
        if (word.length >= 4) word = word.replace(/^[وف](?=.{3})/, '');
        var previous;
        do {
            previous = word;
            word = word.replace(
                /(?:هما|كما|تم|هم|هن|كم|نا|ها|ان|ات|ون|ين|يه|ه|ي)$/,
                function (suffix) {
                    return word.length - suffix.length >= 3 ? '' : suffix;
                },
            );
        } while (word !== previous && word.length > 3);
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

    var concepts = new Map();
    var conceptWords = new Map();
    var replaced = new Set();
    conceptList.forEach(function (entry) {
        var parts = entry.split(/[:=]/);
        if (entry.indexOf('=') >= 0)
            keywords(parts[0]).forEach(function (key) {
                replaced.add(key);
            });
        var extra = keywords(parts[1]);
        keywords(parts[0]).forEach(function (key) {
            var list = concepts.get(key) || [];
            extra.forEach(function (word) {
                if (word !== key && list.indexOf(word) < 0) list.push(word);
            });
            concepts.set(key, list);
            conceptWords.set(
                key,
                ((conceptWords.get(key) || '') + ' ' + parts[1].trim()).trim(),
            );
        });
    });

    // The Quranic wording of the everyday terms in a question, for meaning search.
    function expansion(question) {
        var words = [];
        Array.from(new Set(keywords(question))).forEach(function (term) {
            if (conceptWords.has(term)) words.push(conceptWords.get(term));
        });
        return words.join(' ').slice(0, 400);
    }

    // Reciprocal rank fusion of the keyword ranking, the meaning ranking and, when loaded,
    // the keyword ranking over tafsir. A verse found by several methods rises above one found
    // by a single method.
    function fuse(lexical, semantic, limit, tafsir) {
        var scores = new Map();
        [lexical, semantic, tafsir || []].forEach(function (list) {
            list.forEach(function (ref, rank) {
                scores.set(ref, (scores.get(ref) || 0) + 1 / (10 + rank + 1));
            });
        });
        return Array.from(scores)
            .sort(function (left, right) {
                return right[1] - left[1];
            })
            .slice(0, limit || 60)
            .map(function (entry) {
                return entry[0];
            });
    }

    // Question terms with full weight, followed by related Quranic terms with a lower weight.
    function queryTerms(question) {
        var terms = new Map();
        Array.from(new Set(keywords(question)))
            .slice(0, 25)
            .forEach(function (term) {
                terms.set(term, 1);
            });
        Array.from(terms.keys()).forEach(function (term) {
            var full = replaced.has(term);
            if (full) terms.delete(term);
            (concepts.get(term) || []).forEach(function (extra) {
                if (full) terms.set(extra, 1);
                else if (!terms.has(extra)) terms.set(extra, 0.6);
            });
        });
        return terms;
    }

    // BM25-style ranking over postings (term -> [{ref, count, length}]). Returns refs.
    // loose: rank every verse that shares a term, for combining with meaning search.
    function rankTerms(postings, size, indexedLength, question, options) {
        var loose = Boolean(options && options.loose);
        var weighted = queryTerms(question);
        // A question word that never occurs in the Quran hands its full weight to the
        // Quranic words that express it.
        weighted.forEach(function (weight, term) {
            if (weight === 1 && !postings.has(term))
                (concepts.get(term) || []).forEach(function (extra) {
                    weighted.set(extra, 1);
                });
        });
        var terms = Array.from(weighted.keys()).filter(function (term) {
            return loose || weighted.get(term) === 1;
        });
        var matches = new Map();
        var averageLength = indexedLength / size;
        terms.forEach(function (term) {
            var termWeight = weighted.get(term);
            var entries = postings.get(term) || [];
            var weight = Math.log(
                1 +
                    (size - entries.length + 0.5) /
                        (entries.length + 0.5),
            );
            if (!entries.length) return;
            entries.forEach(function (entry) {
                var ranking = matches.get(entry.ref) || {
                    score: 0,
                    terms: 0,
                };
                var lengthFactor =
                    1.2 * (0.25 + (0.75 * entry.length) / averageLength);
                ranking.score +=
                    (termWeight * weight * (entry.count * 2.2)) /
                    (entry.count + lengthFactor);
                ranking.terms++;
                matches.set(entry.ref, ranking);
            });
        });
        var required = loose ? 1 : Math.max(1, Math.ceil(terms.length / 2));
        return Array.from(matches)
            .filter(function (candidate) {
                return candidate[1].terms >= required;
            })
            .sort(function (left, right) {
                return right[1].score - left[1].score;
            })
            .slice(0, loose ? 60 : 36)
            .map(function (candidate) {
                return candidate[0];
            });
    }

    // Keyword index over each verse's plain-Arabic explanation (tafsir), loaded with meaning
    // search. data.terms maps a stemmed word to [verse number, count, verse number, count, ...];
    // the file holds only stemmed words and counts, not readable tafsir text.
    function createTermIndex(data, ayat) {
        if (
            !data ||
            data.version !== 1 ||
            !Array.isArray(data.lengths) ||
            data.lengths.length !== ayat.length ||
            typeof data.terms !== 'object'
        )
            throw new Error('Invalid tafsir term index');
        var refs = ayat.map(function (ayah) {
            return ayah.sura_id + ':' + ayah.verse_id;
        });
        var postings = new Map();
        var indexedLength = data.lengths.reduce(function (sum, length) {
            return sum + length;
        }, 0);
        Object.keys(data.terms).forEach(function (term) {
            var flat = data.terms[term];
            var entries = [];
            for (var i = 0; i + 1 < flat.length; i += 2)
                entries.push({
                    ref: refs[flat[i]],
                    count: flat[i + 1],
                    length: data.lengths[flat[i]],
                });
            postings.set(term, entries);
        });
        return {
            search: function (question) {
                return rankTerms(
                    postings,
                    refs.length,
                    indexedLength,
                    question,
                    { loose: true },
                );
            },
        };
    }

    // Keyword index over the verse text, for combining with meaning search.
    function createVerseIndex(ayat) {
        var postings = new Map();
        var indexedLength = 0;
        ayat.forEach(function (ayah) {
            var ref = ayah.sura_id + ':' + ayah.verse_id;
            var words = keywords(ayah.text);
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
        });
        return {
            search: function (question) {
                return rankTerms(postings, ayat.length, indexedLength, question, {
                    loose: true,
                });
            },
        };
    }

    return {
        expansion: expansion,
        fuse: fuse,
        createVerseIndex: createVerseIndex,
        createTermIndex: createTermIndex,
    };
})();

export { QuranRetrieval };
