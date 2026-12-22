// The catalog contains answer points and references. Only the bundled corpus supplies verse text.
var QuranQuestions = (function () {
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
        return QuranNumerals.toLatin(text.normalize('NFKC'))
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

    function comparable(text) {
        return normalize(text)
            .replace(/^(?:لو سمحت |من فضلك |اريد ان اعرف )/, '')
            .replace(
                / (?:من فضلك|لو سمحت|في القران(?: الكريم)?|بحسب القران(?: الكريم)?)$/,
                '',
            );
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

    function createCorpus(ayat, suwar) {
        var names = new Map();
        var verses = new Map();
        var postings = new Map();
        var indexedLength = 0;

        suwar.forEach(function (surah) {
            var name = normalize(surah.title);
            names.set(name, surah.order);
            names.set(name.replace(/^ال/, ''), surah.order);
        });

        ayat.forEach(function (ayah) {
            var ref = ayah.sura_id + ':' + ayah.verse_id;
            var text = ayah.text.trim();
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
            var direct = QuranNumerals.toLatin(question)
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

        // loose: rank every verse that shares a term, for combining with meaning search.
        function search(question, options) {
            return rankTerms(
                postings,
                verses.size,
                indexedLength,
                question,
                options,
            ).map(function (ref) {
                return verses.get(ref);
            });
        }

        return {
            verse: function (ref) {
                return verses.get(ref);
            },
            reference: reference,
            search: search,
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

        function related(question) {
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
                .slice(0, 3)
                .map(function (match) {
                    return match[0];
                });
        }

        return {
            topics: topics,
            answer: function (question) {
                return aliases.get(comparable(question)) || null;
            },
            related: related,
        };
    }

    return {
        normalize: normalize,
        queryTerms: queryTerms,
        expansion: expansion,
        fuse: fuse,
        keywords: keywords,
        createTermIndex: createTermIndex,
        createCorpus: createCorpus,
        createCatalog: createCatalog,
    };
})();

myApp.controller(
    'QuranQuestionsController',
    function ($scope, $http, $window, $timeout, $location) {
        'use strict';

        var vm = this;
        var modelPath = 'models/quran-questions-e5-v3/';
        var corpus,
            catalog,
            worker,
            tafsirIndex,
            timeout,
            queryId = 0,
            destroyed = false;
        var resultPool = [],
            lexicalResults = [],
            looseLexicalRefs = [],
            semanticResults = null;
        vm.input = '';
        vm.topics = [];
        vm.examples = [];
        vm.topicFilter = '';
        vm.results = [];
        vm.retrieval = {
            available: false,
            status: 'idle',
            progress: null,
            message: '',
        };

        function showResults(results) {
            resultPool = results;
            vm.results = results.slice(0, 6);
            vm.canShowMore = results.length > vm.results.length;
        }

        function stopWorker() {
            queryId++;
            if (timeout) $timeout.cancel(timeout);
            timeout = null;
            if (worker) worker.terminate();
            worker = null;
            vm.retrieval.progress = null;
            vm.retrieval.status = 'idle';
        }

        vm.matchesTopic = function (topic) {
            return topic.filterText.includes(
                QuranQuestions.normalize(vm.topicFilter || ''),
            );
        };

        vm.loadCatalog = function () {
            vm.ready = false;
            vm.error = '';
            $http
                .get('data/quran-questions.json', {
                    params: {
                        v:
                            typeof QuranRelease === 'undefined'
                                ? 'dev'
                                : QuranRelease.current,
                    },
                })
                .then(function (response) {
                    if (destroyed) return;
                    corpus = QuranQuestions.createCorpus(all_ayat, all_suwar);
                    catalog = QuranQuestions.createCatalog(
                        response.data,
                        corpus,
                    );
                    vm.topics = catalog.topics;
                    vm.examples = vm.topics.slice(0, 4);
                    vm.ready = true;
                    readLocation();
                })
                .catch(function () {
                    if (!destroyed)
                        vm.error = 'تعذّر تحميل الأسئلة. حاول مرة أخرى.';
                });
        };

        function showQuestion(question) {
            if (
                vm.retrieval.status === 'loading' ||
                vm.retrieval.status === 'searching'
            )
                stopWorker();
            vm.retrieval.message = '';
            vm.submitted = question;
            vm.answer = question ? catalog.answer(question) : null;
            var direct =
                question && !vm.answer ? corpus.reference(question) : null;
            vm.reference = direct !== null;
            vm.relatedTopics =
                question && !vm.answer && !vm.reference
                    ? catalog.related(question)
                    : [];
            semanticResults = null;
            lexicalResults =
                !question || vm.answer || vm.reference
                    ? []
                    : corpus.search(question);
            looseLexicalRefs =
                !question || vm.answer || vm.reference
                    ? []
                    : corpus
                          .search(question, { loose: true })
                          .map(function (verse) {
                              return verse.ref;
                          });
            vm.canSwitchResults = false;
            vm.showingSemantic = false;
            vm.resultTitle = vm.reference
                ? 'الآيات المطلوبة'
                : 'آيات توافق كلمات السؤال';
            showResults(direct || lexicalResults);
        }

        function readLocation() {
            if (!vm.ready) return;
            var raw = $location.search().q;
            var question =
                typeof raw === 'string' && raw.length < 4096
                    ? QuranSearchLink.parameters({ q: raw }).question
                    : '';
            question =
                typeof question === 'string' && question.length <= 320
                    ? question.trim()
                    : '';
            if (question === vm.submitted) return;
            vm.input = question;
            showQuestion(question);
        }

        vm.ask = function () {
            var question = vm.input.trim();
            if (!vm.ready || !question || question.length > 320) return;
            showQuestion(question);
            $location.search({
                q: QuranSearchLink.encode({ question: question }),
            });
            $timeout(function () {
                var response =
                    $window.document.getElementById('questions-response');
                if (response && !destroyed) response.focus();
            });
        };

        vm.choose = function (topic) {
            vm.input = topic.question;
            vm.ask();
        };

        vm.more = function () {
            vm.results = resultPool.slice(0, vm.results.length + 6);
            vm.canShowMore = resultPool.length > vm.results.length;
        };

        vm.switchResults = function () {
            if (!semanticResults) return;
            vm.showingSemantic = !vm.showingSemantic;
            vm.resultTitle = vm.showingSemantic
                ? 'آيات مقترحة للقراءة'
                : 'آيات توافق كلمات السؤال';
            showResults(vm.showingSemantic ? semanticResults : lexicalResults);
        };

        vm.cancelSemantic = function () {
            stopWorker();
            vm.retrieval.message = 'توقّف البحث عن الآيات ذات الصلة.';
        };

        vm.canSearchSemantically = function () {
            return (
                vm.retrieval.available &&
                !vm.answer &&
                !vm.reference &&
                /[\u0621-\u063a\u0641-\u064a]/u.test(vm.submitted || '')
            );
        };

        vm.searchSemantically = function () {
            if (
                !vm.canSearchSemantically() ||
                vm.retrieval.status === 'loading' ||
                vm.retrieval.status === 'searching'
            )
                return;
            var id = ++queryId;
            vm.retrieval.message = '';
            vm.retrieval.status = worker ? 'searching' : 'loading';
            vm.retrieval.progress = null;

            function failed() {
                if (id !== queryId) return;
                stopWorker();
                vm.retrieval.message =
                    'تعذّر البحث عن الآيات ذات الصلة. يمكنك المحاولة مجددًا.';
            }

            // The tafsir keyword index is optional: without it the page fuses two rankings.
            if (!tafsirIndex)
                tafsirIndex = $http
                    .get(modelPath + 'tafsir-terms.json')
                    .then(function (response) {
                        return QuranQuestions.createTermIndex(
                            response.data,
                            all_ayat,
                        );
                    })
                    .catch(function () {
                        tafsirIndex = null;
                        return null;
                    });
            var termIndex = tafsirIndex;
            try {
                if (!worker)
                    worker = new $window.Worker(modelPath + 'worker.js', {
                        type: 'module',
                    });
                worker.onerror = function () {
                    $scope.$evalAsync(failed);
                };
                worker.onmessage = function (event) {
                    var message = event.data;
                    $scope.$evalAsync(function () {
                        if (id !== queryId || message.id !== id) return;
                        if (message.progress) {
                            var progress = message.progress;
                            vm.retrieval.progress =
                                progress.total > 0
                                    ? Math.min(
                                          100,
                                          Math.round(
                                              (100 * progress.loaded) /
                                                  progress.total,
                                          ),
                                      )
                                    : null;
                            if (vm.retrieval.progress === 100)
                                vm.retrieval.status = 'searching';
                            return;
                        }
                        if (!Array.isArray(message.results)) {
                            failed();
                            return;
                        }
                        termIndex.then(function (index) {
                            if (id !== queryId) return;
                            $timeout.cancel(timeout);
                            timeout = null;
                            vm.retrieval.status = 'ready';
                            vm.retrieval.progress = null;
                            // Combine meaning search with the keyword rankings of the same
                            // question over the verses and over their tafsir.
                            semanticResults = QuranQuestions.fuse(
                                looseLexicalRefs,
                                Array.from(
                                    new Set(
                                        message.results.map(function (match) {
                                            return match.ref;
                                        }),
                                    ),
                                ),
                                36,
                                index ? index.search(vm.submitted) : [],
                            )
                                .map(corpus.verse)
                                .filter(Boolean);
                            vm.canSwitchResults = true;
                            vm.showingSemantic = false;
                            vm.switchResults();
                        });
                    });
                };
                worker.postMessage({
                    id: id,
                    question: QuranNumerals.toLatin(vm.submitted),
                    expansion: QuranQuestions.expansion(vm.submitted),
                });
                timeout = $timeout(failed, 120000);
            } catch (error) {
                failed();
            }
        };

        vm.loadCatalog();
        if ($window.Worker) {
            $http.get(modelPath + 'manifest.json').then(function (response) {
                var info = response.data;
                if (
                    destroyed ||
                    info.version !== 1 ||
                    info.count !== all_ayat.length ||
                    !(info.totalBytes > 0)
                )
                    return;
                vm.retrieval.available = true;
                vm.retrieval.megabytes = Math.ceil(
                    info.totalBytes / 1024 / 1024,
                );
            }, angular.noop);
        }

        $scope.$on('$routeUpdate', readLocation);
        $scope.$on('$destroy', function () {
            destroyed = true;
            stopWorker();
        });
    },
);
