import {
    ANYWHERE_BREAK,
    all_ayat,
    all_suwar,
    ANY_SINGLE_LETTER,
    countByAttributes,
    DAMMA,
    excludedBy,
    FATHA,
    getRegexPatternForString,
    highlightRanges,
    highlightText,
    KASRA,
    // The builder's parts plus the root part; see QuranSearchBlocks.
    QuranSearchBlocks as QuranQueryBuilder,
    QuranResults,
    QuranSearchLink,
    removeHarakatOfLastHarf,
    SAME_AYAH,
    SHADDA,
    SUKUN,
    uniqueItems,
} from '../core/quran-engine.mjs';
import {
    ayatDocument,
    ayatWorkbook,
    DOCX_TYPE,
    XLSX_TYPE,
} from '../core/office-files.mjs';
import { createLibraryStore, QuranLibraryData } from './search-library.mjs';

const LAST_AYAH = 'last';
const PAGE_SIZE = 20;
const INITIAL_FREQUENCIES = 200;
const MORE_FREQUENCIES = 1000;
const BOUNDARY = '\uE004';
const SIDES = new RegExp('([' + ANYWHERE_BREAK + SAME_AYAH + '])');
const ayatByReference = new Map(
    all_ayat.map((ayah) => [referenceKey(ayah), ayah]),
);

function referenceKey(ayah, offset = 0) {
    return ayah.sura_id + ':' + (ayah.verse_id + offset);
}

function endsSurah(ayah) {
    return ayah.verse_id === all_suwar[ayah.sura_id - 1]['number of ayat'];
}

function trueKeys(value) {
    return Object.keys(value).filter((key) => value[key] === true);
}

function makeSelections(value) {
    return Object.fromEntries(
        String(value || '')
            .split(',')
            .filter(Boolean)
            .map((key) => [key, true]),
    );
}

function flag(value) {
    return typeof value === 'string'
        ? value !== 'false' && value !== ''
        : Boolean(value);
}

function readConfig(params) {
    const excludePartOfWords = flag(params.exclude_part_of_words);
    return {
        searchFromBeginning: flag(params.search_only_from_beginning),
        searchOnEnd: flag(params.search_only_on_end),
        excludePartOfWords,
        wordMatch: QuranQueryBuilder.wordModes.some(
            (mode) => mode.value === params.word_match,
        )
            ? params.word_match
            : excludePartOfWords
              ? 'whole'
              : 'contains',
    };
}

function normalizeParams(params) {
    return QuranSearchLink.parameters(params || {});
}

function urlFingerprint(params) {
    return JSON.stringify(
        Object.entries(params || {}).sort(([left], [right]) =>
            left.localeCompare(right),
        ),
    );
}

function searchFingerprint(params) {
    const { filter_results, filter_suwar, ...query } = params;
    return urlFingerprint(query);
}

/**
 * Search results, draft builder settings and library state.
 * The page supplies its URL and view update hooks; the search engine does not depend on Angular.
 */
export function createSearchState({
    location,
    window: browser = globalThis,
    onChange = () => {},
    ayat = all_ayat,
}) {
    const vm = {
        suwar: all_suwar,
        foundAyat: [],
        filteredAyat: [],
        pagedItems: [],
        visibleFoundWords: [],
        resultsGroup: [],
        suwarGroup: [],
        itemsPerPage: PAGE_SIZE,
        currentPage: 0,
        queryExclusions: [],
        queryRequirements: [],
        queryBlocks: [],
        searchWaiting: false,
        useResults: {},
        useSuwar: {},
        searchQueryRegex: null,
        userSearchQuery: '',
        resultsCrossAyah: false,
        resultsHaveCaptures: false,
        isSearchDone: false,
        hasInputError: false,
        showAllWords: false,
        showOnlySelectedResults: false,
        isLoading: false,
        changeCountsAsPerFilter: false,
        sortBy: 'counts',
        countedAyahAttributes: { matched: {}, sura_id: {} },
        resultStats: QuranResults.summary([]),
        distinctAyahCount: 0,
        searchConfig: readConfig({}),
        // What was typed in the main search box for the search that is open.
        searchRequest: '',
        // ayah: a number, or LAST_AYAH for the last one of its surah.
        reference: { ayah: null, surah: null },
        shouldRemoveLastHarakah: false,
        FATHA,
        DAMMA,
        KASRA,
        SHADDA,
        SUKUN,
        ANY_SINGLE_LETTER,
    };
    let rawParams = null;
    let currentParams = {};
    let destroyed = false;
    // Parts still loading the words of a root; a search waits for them.
    const pendingParts = new Set();
    const references =
        ayat === all_ayat
            ? ayatByReference
            : new Map(ayat.map((ayah) => [referenceKey(ayah), ayah]));
    const library = createLibraryStore(browser);

    function notify(action) {
        if (destroyed) return;
        action();
        onChange();
    }

    function later(action, delay = 0) {
        browser.setTimeout(() => notify(action), delay);
    }

    function searchParameters() {
        return currentParams;
    }

    function saveParameters(params, options) {
        currentParams = params;
        rawParams = { q: QuranSearchLink.encode(params) };
        location.write(rawParams, options);
    }

    function currentSearchParameters() {
        return {
            ...searchParameters(),
            filter_results: trueKeys(vm.useResults).join(','),
            filter_suwar: trueKeys(vm.useSuwar).join(','),
        };
    }

    function publicBaseUrl() {
        return location.baseUrl();
    }

    function download(contents, type, filename) {
        const blob = new browser.Blob([contents], { type });
        const url = browser.URL.createObjectURL(blob);
        const link = browser.document.createElement('a');
        link.href = url;
        link.download = filename;
        browser.document.body.appendChild(link);
        link.click();
        link.remove();
        browser.setTimeout(() => browser.URL.revokeObjectURL(url), 1000);
    }

    function clearSharing() {
        vm.shareUrl = '';
        vm.copyLinkStatus = '';
    }

    vm.libraryForm = { name: '', group: 'عام', filter: null };
    vm.libraryEntries = [];
    vm.libraryGroups = [];
    function refreshLibrary() {
        vm.libraryEntries = library.read();
        vm.libraryGroups = Array.from(
            new Set(
                vm.libraryEntries.map(function (entry) {
                    return entry.group;
                }),
            ),
        ).sort(function (a, b) {
            return a.localeCompare(b);
        });
        if (
            vm.libraryForm.filter &&
            !vm.libraryGroups.includes(vm.libraryForm.filter)
        )
            vm.libraryForm.filter = null;
    }
    function libraryAction(action) {
        try {
            vm.libraryStatus = action();
            refreshLibrary();
        } catch (error) {
            vm.libraryStatus = error.message;
        }
    }
    libraryAction(function () {
        return '';
    });
    vm.libraryMatchesGroup = function (entry) {
        return !vm.libraryForm.filter || entry.group === vm.libraryForm.filter;
    };
    vm.saveToLibrary = function () {
        if (!vm.isSearchDone || vm.queryEdited) {
            vm.libraryStatus =
                'نفّذ البحث أولاً لحفظ إعداداته ونتائجه الحالية.';
            return;
        }
        libraryAction(function () {
            library.save({
                name: vm.libraryForm.name,
                group: vm.libraryForm.group || 'عام',
                q: QuranSearchLink.encodePlain(currentSearchParameters()),
            });
            vm.libraryForm.filter = null;
            return 'تم حفظ البحث في هذا المتصفح.';
        });
    };
    vm.openLibrarySearch = function (entry) {
        libraryAction(function () {
            var safe = QuranLibraryData.entry(entry);
            var link = {
                q: QuranSearchLink.encode(
                    QuranSearchLink.parameters({ q: safe.q }),
                ),
            };
            vm.restoreLocation(link, true);
            location.write(link, { fragment: '' });
            return 'تم فتح البحث المحفوظ.';
        });
    };
    vm.editLibrarySearch = function (entry) {
        vm.libraryEdit = { id: entry.id, name: entry.name, group: entry.group };
    };
    vm.cancelLibraryEdit = function () {
        vm.libraryEdit = null;
    };
    vm.applyLibraryEdit = function () {
        libraryAction(function () {
            var edit = vm.libraryEdit;
            library.edit(edit.id, edit.name, edit.group || 'عام');
            vm.libraryEdit = null;
            return 'تم تعديل الاسم والمجموعة.';
        });
    };
    vm.removeLibrarySearch = function (entry) {
        libraryAction(function () {
            vm.removedLibrarySearch = library.remove(entry.id);
            return 'تم حذف البحث. يمكنك التراجع الآن.';
        });
    };
    vm.undoLibraryRemove = function () {
        libraryAction(function () {
            library.restore(vm.removedLibrarySearch);
            vm.removedLibrarySearch = null;
            return 'تمت استعادة البحث.';
        });
    };
    vm.exportLibrary = function () {
        libraryAction(function () {
            download(
                QuranLibraryData.export(library.read()),
                'application/json;charset=utf-8',
                'quran-search-library.json',
            );
            return 'تم تصدير المكتبة.';
        });
    };
    vm.importLibraryFile = function (file) {
        if (!file || file.size > 1024 * 1024) {
            vm.libraryStatus = 'اختر ملف JSON لا يتجاوز 1 ميغابايت.';
            return;
        }
        vm.importingLibrary = true;
        var reader = new browser.FileReader();
        reader.onload = function () {
            notify(function () {
                libraryAction(function () {
                    var added = library.import(reader.result);
                    return (
                        'تم استيراد ' +
                        added +
                        ' من الأبحاث الجديدة؛ تُتجاوز النسخ المتطابقة.'
                    );
                });
                vm.importingLibrary = false;
            });
        };
        reader.onerror = function () {
            notify(function () {
                vm.libraryStatus = 'تعذرت قراءة الملف. لم تتغير المكتبة.';
                vm.importingLibrary = false;
            });
        };
        reader.readAsText(file);
    };
    function onLibraryStorage(event) {
        if (event.key === library.key || event.key === null)
            notify(function () {
                libraryAction(function () {
                    return 'تم تحديث المكتبة من نافذة أخرى.';
                });
            });
    }
    browser.addEventListener?.('storage', onLibraryStorage);

    vm.contextAyah = function (group, direction) {
        const edge = direction === 'before' ? group.ayat[0] : group.ayat.at(-1);
        return (
            edge &&
            references.get(referenceKey(edge, direction === 'before' ? -1 : 1))
        );
    };

    vm.toggleResultContext = function (group, direction) {
        if (!vm.contextAyah(group, direction)) return;
        const key = direction === 'before' ? 'showPrevious' : 'showNext';
        group[key] = !group[key];
    };

    vm.isCrossAyah = () =>
        vm.queryBlocks.some((block) => block.type === 'ayahBreak');

    /**
     * Where the words of the required roots stand, or null when no single ayah of the text has them all.
     * Words removed by a word exclusion do not count.
     */
    function requiredRanges(text, exclusions) {
        const ranges = [];
        for (const patterns of vm.queryRequirements) {
            let met = false;
            let start = 0;
            for (const part of text.split(BOUNDARY)) {
                const found = patterns.map((pattern) =>
                    Array.from(part.matchAll(pattern), (match) => match.indices[0]).filter(
                        (range) => !excludedBy(exclusions, 'word', QuranQueryBuilder.wordContext(part, range)),
                    ),
                );
                if (found.every((places) => places.length)) {
                    met = true;
                    for (const [from, to] of found.flat()) ranges.push([from + start, to + start]);
                }
                start += part.length + BOUNDARY.length;
            }
            if (!met) return null;
        }
        return ranges;
    }

    /** What one pattern finds in a text: the matched or collected texts, their places, and how often it matched. */
    function findIn(text, regex, exclusions, wordRules) {
        const values = [];
        const ranges = [];
        let count = 0;
        const wordText = wordRules ? text.replaceAll(BOUNDARY, ' ') : text;
        regex.lastIndex = 0;

        let match;
        while ((match = regex.exec(text))) {
            if (!match[0].trim()) {
                if (regex.lastIndex === match.index) regex.lastIndex++;
                continue;
            }
            if (match.length > 1) vm.resultsHaveCaptures = true;
            const offset = match.length > 1 ? 1 : 0;
            const found = match.slice(offset).filter((value, position) => {
                if (typeof value !== 'string' || !value.trim()) return false;
                const range = match.indices[position + offset];
                if (
                    !range ||
                    (wordRules && excludedBy(exclusions, 'word', QuranQueryBuilder.wordContext(wordText, range)))
                )
                    return false;
                ranges.push(range);
                return true;
            });

            if (found.length) {
                count++;
                if (!wordRules) ranges.push(match.indices[0]);
                values.push(...found.map((value) => value.replaceAll(BOUNDARY, '۝')));
            } else {
                // An excluded match must not hide another one that starts inside it.
                regex.lastIndex = match.index + 1;
            }
        }
        return { values, ranges, count };
    }

    /**
     * regexes: one per side of «في أي موضع من الآيتين» and «ومعه في الآية نفسها»; all sides must match.
     * The sides of the second one share their ayah.
     */
    function matchAyat(query, regexes) {
        const exclusions = vm.queryExclusions;
        const wordRules = exclusions.some((rule) => rule.scope === 'word');
        let ayahCount = 0;
        const pieces = query.split(SIDES);
        const sides = regexes.map((regex, index) => {
            const from = index && pieces[2 * index - 1] === SAME_AYAH ? ayahCount - 1 : ayahCount;
            ayahCount = from + pieces[2 * index].split(BOUNDARY).length;
            return { regex, from, to: ayahCount };
        });
        const groups = [];
        const inLastAyah = vm.reference.ayah === LAST_AYAH;

        for (const [index, source] of ayat.entries()) {
            if (vm.reference.ayah && !inLastAyah && source.verse_id !== vm.reference.ayah)
                continue;
            if (vm.reference.surah && source.sura_id !== vm.reference.surah)
                continue;

            const parts = ayat.slice(index, index + ayahCount);
            if (
                parts.length !== ayahCount ||
                parts.some(
                    (part, offset) =>
                        part.sura_id !== source.sura_id ||
                        part.verse_id !== source.verse_id + offset,
                )
            )
                continue;
            // Several ayat can only end with the last one: none follows it in its surah.
            if (inLastAyah && !endsSurah(parts.at(-1))) continue;

            const text = parts.map((part) => part.text).join(BOUNDARY);
            if (excludedBy(exclusions, 'verse', text)) continue;
            // Required words are highlighted too, beside the matches of the other parts.
            const ranges = requiredRanges(text, exclusions);
            if (!ranges) continue;
            const exact_match = [];
            let occurrenceCount = 0;
            for (const { regex, from, to } of sides) {
                const start = parts.slice(0, from).reduce((sum, part) => sum + part.text.length + BOUNDARY.length, 0);
                const sideText = parts.slice(from, to).map((part) => part.text).join(BOUNDARY);
                const found = findIn(sideText, regex, exclusions, wordRules);
                occurrenceCount = found.count;
                if (!found.count) break;
                exact_match.push(...found.values);
                for (const [first, last] of found.ranges) ranges.push([first + start, last + start]);
            }
            if (!occurrenceCount) continue;
            // Sides that match together are one match, however often each word is in them.
            if (sides.length > 1) occurrenceCount = 1;

            let position = 0;
            const verseParts = parts.map((part) => {
                const start = position;
                position += part.text.length + 1;
                const localRanges = ranges
                    .map((range) => [
                        Math.max(start, range[0]) - start,
                        Math.min(position - 1, range[1]) - start,
                    ])
                    .filter((range) => range[1] > range[0]);
                return {
                    ...part,
                    ranges: localRanges,
                    text_with_highlight: highlightRanges(
                        part.text,
                        localRanges,
                    ),
                };
            });
            const text_with_highlight = wordRules || sides.length > 1
                ? highlightRanges(text, ranges)
                : highlightText(text, regexes[0]);
            const matched = vm.shouldRemoveLastHarakah
                ? exact_match.map(removeHarakatOfLastHarf)
                : exact_match.slice();
            groups.push({
                ...source,
                parts,
                text,
                exact_match,
                matched,
                occurrenceCount,
                ayat: verseParts,
                text_with_highlight,
            });
        }
        return groups;
    }

    function updateVisibleFrequencies(resetWords) {
        const count = resetWords
            ? INITIAL_FREQUENCIES
            : Math.max(INITIAL_FREQUENCIES, vm.visibleFoundWords.length);
        vm.visibleFoundWords = vm.showAllWords
            ? vm.resultsGroup
            : vm.resultsGroup.slice(0, count);
    }

    function filterResults(resetWords = false) {
        const words = new Set(trueKeys(vm.useResults));
        const surahs = new Set(trueKeys(vm.useSuwar));
        vm.filteredAyat = vm.foundAyat.filter(
            (ayah) =>
                (!words.size || ayah.matched.some((word) => words.has(word))) &&
                (!surahs.size || surahs.has(String(ayah.sura_id))),
        );
        vm.resultStats = QuranResults.summary(vm.filteredAyat);
        vm.distinctAyahCount = vm.resultStats.ayat;
        vm.countedAyahAttributes = countByAttributes(
            vm.changeCountsAsPerFilter ? vm.filteredAyat : vm.foundAyat,
            ['matched', 'sura_id'],
        );
        vm.resultsGroup = uniqueItems(vm.foundAyat, 'matched');
        vm.suwarGroup = uniqueItems(vm.foundAyat, 'sura_id');
        if (vm.sortBy === 'letters') {
            vm.resultsGroup.sort((left, right) => left.localeCompare(right));
            vm.suwarGroup.sort((left, right) =>
                all_suwar[left - 1].title.localeCompare(
                    all_suwar[right - 1].title,
                ),
            );
        } else if (vm.sortBy === 'counts') {
            const { matched, sura_id } = vm.countedAyahAttributes;
            vm.resultsGroup.sort(
                (left, right) => (matched[right] || 0) - (matched[left] || 0),
            );
            vm.suwarGroup.sort(
                (left, right) => (sura_id[right] || 0) - (sura_id[left] || 0),
            );
        }
        vm.pagedItems = [];
        for (let index = 0; index < vm.filteredAyat.length; index += PAGE_SIZE)
            vm.pagedItems.push(vm.filteredAyat.slice(index, index + PAGE_SIZE));
        vm.currentPage = 0;
        updateVisibleFrequencies(
            resetWords ||
                (vm.changeCountsAsPerFilter && vm.sortBy === 'counts'),
        );
    }

    vm.filtersChanged = () => filterResults();
    vm.sortChanged = () => filterResults(true);
    vm.clearResultsFilter = function () {
        vm.useResults = {};
        vm.filtersChanged();
    };
    vm.clearSuwarFilter = function () {
        vm.useSuwar = {};
        vm.filtersChanged();
    };
    vm.groupToPages = () => filterResults();
    vm.range = function (start, end) {
        if (end === undefined) {
            end = start;
            start = 0;
        }
        return Array.from(
            { length: Math.max(0, end - start) },
            (_, index) => index + start,
        );
    };
    vm.setPage = function (index) {
        if (
            Number.isInteger(index) &&
            index >= 0 &&
            index < vm.pagedItems.length
        )
            vm.currentPage = index;
    };
    vm.prevPage = () => vm.setPage(vm.currentPage - 1);
    vm.nextPage = () => vm.setPage(vm.currentPage + 1);
    vm.loadMoreItems = function () {
        if (vm.visibleFoundWords.length < vm.resultsGroup.length) {
            vm.visibleFoundWords = vm.resultsGroup.slice(
                0,
                vm.visibleFoundWords.length + MORE_FREQUENCIES,
            );
        }
    };
    vm.onScroll = function (element) {
        if (
            element &&
            element.scrollTop + element.clientHeight + 150 >=
                element.scrollHeight
        )
            vm.loadMoreItems();
    };

    function startSearchingByEnteredText(query) {
        vm.foundAyat = [];
        const sides = query.split(SIDES).filter((_, index) => index % 2 === 0);
        vm.resultsCrossAyah = query.includes(ANYWHERE_BREAK) || query.includes(BOUNDARY);
        vm.resultsHaveCaptures = vm.queryBlocks.some(
            (block) =>
                ['capture', 'context'].includes(block.type) ||
                (block.type === 'symbol' && block.symbolMode !== 'only'),
        );
        // The first part is at the start of its ayah, and the last part at the end of its own.
        const regexes = sides.map((side, index) =>
            getRegexPatternForString(side, {
                ...vm.searchConfig,
                searchFromBeginning: vm.searchConfig.searchFromBeginning && !index,
                searchOnEnd: vm.searchConfig.searchOnEnd && index === sides.length - 1,
            }),
        );
        vm.searchQueryRegex = query && regexes.every(Boolean) ? regexes[0] : null;
        vm.isSearchDone = Boolean(vm.searchQueryRegex);
        vm.hasInputError = Boolean(query && !vm.searchQueryRegex);
        if (vm.searchQueryRegex)
            vm.foundAyat = matchAyat(query, regexes);
        vm.sortBy = 'counts';
        vm.changeCountsAsPerFilter = false;
        filterResults(true);
    }

    function scrollToResults() {
        later(() =>
            browser.document
                ?.getElementById('main-container')
                ?.scrollIntoView(),
        );
    }
    vm.scrollToMainContainer = function () {
        if (!vm.isSearchDone) return;
        location.write(rawParams, { fragment: 'main-container' });
        scrollToResults();
    };

    var nextBlockId = 0;
    vm.blockTypes = QuranQueryBuilder.types;
    vm.harakahOptions = QuranQueryBuilder.marks;
    vm.letterOptions = QuranQueryBuilder.alphabet;
    vm.repetitionOptions = QuranQueryBuilder.repetitions;
    vm.wordMatchOptions = QuranQueryBuilder.wordModes;
    vm.blockPreview = QuranQueryBuilder.preview;
    vm.textMatchOptions = QuranQueryBuilder.textModes;
    vm.symbolOptions = QuranQueryBuilder.symbols;
    vm.symbolInfo = QuranQueryBuilder.symbolInfo;
    vm.listMatchOptions = QuranQueryBuilder.listModes;
    vm.gapOptions = QuranQueryBuilder.gapModes;
    vm.ayahModeOptions = QuranQueryBuilder.ayahModes;
    vm.distanceDescription = QuranQueryBuilder.distanceDescription;
    vm.newBlockType = 'text';
    vm.builderError = '';
    vm.queryEdited = false;

    function setConditions(compiled) {
        vm.queryExclusions = (compiled.exclusions || []).map(function (rule) {
            return {
                scope: rule.scope,
                pattern: getRegexPatternForString(rule.query, {
                    wordMatch: 'contains',
                }),
            };
        });
        vm.queryRequirements = (compiled.requirements || []).map((queries) =>
            queries.map((query) => getRegexPatternForString(query, { wordMatch: 'contains' })),
        );
    }

    function restoreBuilder(query) {
        var blocks = null;
        var saved = searchParameters().qb;
        if (typeof saved === 'string') {
            try {
                var candidate = JSON.parse(saved);
                if (
                    Array.isArray(candidate) &&
                    QuranQueryBuilder.compile(candidate).query === query
                )
                    blocks = candidate;
            } catch (error) {
                /* Older links need no structured query. */
            }
        }
        if (!blocks) blocks = QuranQueryBuilder.parse(query);
        vm.savedQueryOnly = !blocks;
        vm.queryBlocks = QuranQueryBuilder.normalise(blocks || []);
        vm.queryBlocks.forEach(function (block) {
            block.id = ++nextBlockId;
        });
        setConditions(QuranQueryBuilder.compile(vm.queryBlocks));
    }

    vm.blockHint = function (block) {
        return vm.blockTypes.find(function (type) {
            return type.value === block.type;
        }).hint;
    };
    vm.builderChanged = function () {
        vm.assistantUndo = null;
        vm.builderError = '';
        vm.hasInputError = false;
        vm.queryEdited = true;
    };
    vm.applyAssistantProposal = function (proposal) {
        if (
            !proposal ||
            proposal.status !== 'suggestion' ||
            !Array.isArray(proposal.blocks) ||
            !proposal.blocks.length ||
            proposal.blocks.length > 30
        )
            return false;
        var compiled = QuranQueryBuilder.compile(proposal.blocks),
            reference = proposal.reference || { surah: null, ayah: null };
        var settings = proposal.settings || {
            searchFromBeginning: false,
            searchOnEnd: false,
            removeLastHarakah: false,
        };
        if (
            ['searchFromBeginning', 'searchOnEnd', 'removeLastHarakah'].some(
                function (key) {
                    return typeof settings[key] !== 'boolean';
                },
            )
        )
            return false;
        var wordMatch = settings.wordMatch || 'contains';
        if (!vm.wordMatchOptions.some((option) => option.value === wordMatch)) return false;
        if (compiled.error) return false;
        // Either number may be left out: a whole surah, or the same ayah of every surah.
        var isNumber = (value, most) => value === null || (Number.isInteger(value) && value >= 1 && value <= most);
        if (
            !isNumber(reference.surah, all_suwar.length) ||
            !(reference.ayah === LAST_AYAH || isNumber(reference.ayah, 286)) ||
            (reference.surah && reference.ayah && reference.ayah !== LAST_AYAH && !references.has(reference.surah + ':' + reference.ayah))
        )
            return false;
        var previous = structuredClone({
            blocks: vm.queryBlocks,
            reference: vm.reference,
            config: vm.searchConfig,
            removeHarakah: vm.shouldRemoveLastHarakah,
            savedOnly: vm.savedQueryOnly,
            edited: vm.queryEdited,
        });
        vm.queryBlocks = QuranQueryBuilder.normalise(
            structuredClone(proposal.blocks),
        );
        vm.queryBlocks.forEach(function (block) {
            block.id = ++nextBlockId;
        });
        vm.reference = structuredClone(reference);
        vm.searchConfig = {
            searchFromBeginning: settings.searchFromBeginning,
            searchOnEnd: settings.searchOnEnd,
            excludePartOfWords: wordMatch === 'whole',
            wordMatch,
        };
        vm.shouldRemoveLastHarakah = settings.removeLastHarakah;
        vm.savedQueryOnly = false;
        vm.builderChanged();
        vm.assistantUndo = previous;
        return true;
    };
    /** Search at once for the parts that a typed request stands for; false when they cannot be used. */
    vm.searchProposal = function (proposal, request) {
        if (!vm.applyAssistantProposal(proposal)) return false;
        // Parts that were edited by hand and never searched for would be lost.
        var undo = vm.assistantUndo.edited ? vm.assistantUndo : null;
        // The replaced parts may still be loading their roots; these ones have theirs.
        pendingParts.clear();
        search(request);
        vm.assistantUndo = undo;
        return true;
    };
    vm.undoAssistantProposal = function () {
        var previous = vm.assistantUndo;
        if (!previous) return;
        vm.queryBlocks = previous.blocks;
        vm.reference = previous.reference;
        vm.searchConfig = previous.config;
        vm.shouldRemoveLastHarakah = previous.removeHarakah;
        vm.savedQueryOnly = previous.savedOnly;
        vm.queryEdited = previous.edited;
        vm.assistantUndo = null;
    };
    function focusBlock(id) {
        later(
            function () {
                var element = browser.document?.getElementById(
                    'query-block-' + id,
                );
                if (element) element.focus();
            },
            0,
            false,
        );
    }
    vm.addBlock = function (requestedType) {
        var type = requestedType || vm.newBlockType;
        var block = QuranQueryBuilder.create(type);
        var onlyBlock = vm.queryBlocks.length === 1 && vm.queryBlocks[0];
        if (
            onlyBlock &&
            onlyBlock.type === 'text' &&
            type !== 'exclude' &&
            (!onlyBlock.value.trim() ||
                ['context', 'between', 'alternatives', 'allRoots', 'related'].includes(type))
        ) {
            // The typed words become the first roots.
            if (type === 'allRoots')
                block.roots = QuranQueryBuilder.create(type, onlyBlock.value).roots;
            if (['context', 'between', 'related'].includes(type))
                block.value = onlyBlock.value;
            if (type === 'alternatives')
                block.choices[0].value = onlyBlock.value;
            vm.queryBlocks = [];
        }
        var previous = vm.queryBlocks
            .filter(function (part) {
                return !QuranQueryBuilder.isCondition(part);
            })
            .slice(-1)[0];
        if (block.type === 'text' && previous && previous.type === 'text')
            block.join = 'space';
        block.id = ++nextBlockId;
        vm.queryBlocks.push(block);
        vm.builderChanged();
        focusBlock(block.id);
    };
    /** «كل كلمات الجذر»: widen a typed word to every Quran word of its root, or narrow it back. */
    vm.canUseRootWords = function (block) {
        return block.type === 'text' && /^\S+$/.test((block.value || '').trim());
    };
    vm.hasSeveralWords = function (block) {
        return (block.value || '').trim().split(/\s+/).length > 1;
    };
    vm.setRootWords = function (block, on) {
        var word = (block.value || '').trim();
        delete block.rootWords;
        if (on) {
            if (!vm.canUseRootWords(block)) return;
            Object.assign(block, QuranQueryBuilder.create('root', word), { join: block.join });
        } else {
            Object.assign(block, QuranQueryBuilder.create('text', word), {
                join: block.join,
                matchMode: 'whole',
            });
        }
        vm.builderChanged();
        focusBlock(block.id);
    };
    vm.changeBlockType = function (block) {
        var value = ['text', 'context', 'between', 'root', 'related'].includes(block.type)
            ? block.value
            : '';
        // Widened words of the kept text stay widened where the new part has the same field.
        var rootWords = (block.rootWords || []).filter(function (entry) {
            return value && entry.field === 'value';
        });
        delete block.rootWords;
        Object.assign(block, QuranQueryBuilder.create(block.type, value), {
            join: block.join,
        });
        if (rootWords.length && !['root', 'related'].includes(block.type)) block.rootWords = rootWords;
        vm.builderChanged();
    };
    vm.addChoice = function (block) {
        if (block.choices.length < 10) block.choices.push({ value: '' });
        vm.builderChanged();
    };
    vm.removeChoice = function (block, index) {
        var minimum = block.type === 'exclude' ? 1 : 2;
        if (block.choices.length > minimum) {
            block.choices.splice(index, 1);
            // Later choices move up one place, and so do their widened words.
            if (Array.isArray(block.rootWords)) {
                block.rootWords = block.rootWords
                    .filter(function (entry) {
                        return entry.field !== 'choice:' + index;
                    })
                    .map(function (entry) {
                        var choice = /^choice:(\d+)$/.exec(entry.field);
                        return choice && Number(choice[1]) > index
                            ? Object.assign({}, entry, { field: 'choice:' + (Number(choice[1]) - 1) })
                            : entry;
                    });
            }
        }
        vm.builderChanged();
    };
    vm.canAddRoot = (block) => block.roots.length < QuranQueryBuilder.maxRoots;
    vm.canRemoveRoot = (block) => block.roots.length > QuranQueryBuilder.minRoots;
    vm.addRoot = function (block) {
        if (vm.canAddRoot(block)) block.roots.push(QuranQueryBuilder.rootEntry());
        vm.builderChanged();
    };
    vm.removeRoot = function (block, index) {
        if (vm.canRemoveRoot(block)) block.roots.splice(index, 1);
        vm.builderChanged();
    };
    vm.wordMatchChanged = function () {
        vm.searchConfig.excludePartOfWords =
            vm.searchConfig.wordMatch === 'whole';
        vm.builderChanged();
    };
    vm.textMatchHint = function (block) {
        return vm.textMatchOptions.find(function (option) {
            return option.value === block.matchMode;
        }).hint;
    };
    vm.wordMatchHint = function () {
        return vm.wordMatchOptions.find(function (option) {
            return option.value === vm.searchConfig.wordMatch;
        }).hint;
    };
    vm.canConnect = function (index) {
        var parts = ['text', 'letter', 'letters', 'alternatives'];
        var previous = vm.queryBlocks
            .slice(0, index)
            .filter(function (part) {
                return !QuranQueryBuilder.isCondition(part);
            })
            .slice(-1)[0];
        return (
            previous &&
            parts.includes(vm.queryBlocks[index].type) &&
            parts.includes(previous.type) &&
            !QuranQueryBuilder.separates(previous, vm.queryBlocks[index])
        );
    };
    vm.hasSpaceBefore = function (index) {
        var previous = vm.queryBlocks
            .slice(0, index)
            .filter(function (part) {
                return !QuranQueryBuilder.isCondition(part);
            })
            .slice(-1)[0];
        return (
            previous &&
            !QuranQueryBuilder.isBreak(previous) &&
            !QuranQueryBuilder.isCondition(vm.queryBlocks[index]) &&
            !QuranQueryBuilder.isBreak(vm.queryBlocks[index]) &&
            !vm.canConnect(index)
        );
    };
    vm.moveBlock = function (index, direction) {
        var destination = index + direction;
        if (destination < 0 || destination >= vm.queryBlocks.length) return;
        var block = vm.queryBlocks.splice(index, 1)[0];
        vm.queryBlocks.splice(destination, 0, block);
        vm.builderChanged();
        focusBlock(block.id);
    };
    vm.removeBlock = function (index) {
        vm.queryBlocks.splice(index, 1);
        vm.builderChanged();
        if (vm.queryBlocks.length)
            focusBlock(
                vm.queryBlocks[Math.min(index, vm.queryBlocks.length - 1)].id,
            );
        else
            later(
                function () {
                    var element =
                        browser.document?.getElementById('new-block-type');
                    if (element) element.focus();
                },
                0,
                false,
            );
    };
    vm.restoreLocation = function (source = location.read(), force = false) {
        if (
            destroyed ||
            (!force &&
                rawParams &&
                urlFingerprint(source) === urlFingerprint(rawParams))
        )
            return;

        const params = normalizeParams(source);
        const restoreQuery =
            force ||
            !rawParams ||
            searchFingerprint(params) !== searchFingerprint(currentParams);
        rawParams = source;
        currentParams = params;
        vm.useResults = makeSelections(params.filter_results);
        vm.useSuwar = makeSelections(params.filter_suwar);

        if (restoreQuery) {
            vm.searchWaiting = false;
            vm.userSearchQuery = typeof params.s === 'string' ? params.s : '';
            vm.searchRequest = typeof params.request === 'string' ? params.request.slice(0, 640) : '';
            vm.reference = {
                ayah: params.ayah === LAST_AYAH ? LAST_AYAH : Number(params.ayah) || null,
                surah: Number(params.surah) || null,
            };
            vm.searchConfig = readConfig(params);
            vm.shouldRemoveLastHarakah = flag(params.remove_harakah);
            vm.builderError = '';
            vm.queryEdited = false;
            vm.assistantUndo = null;
            clearSharing();
            restoreBuilder(vm.userSearchQuery);
            startSearchingByEnteredText(vm.userSearchQuery);
        } else {
            filterResults();
        }
        // An older, longer link becomes a short one once it opens.
        if (vm.userSearchQuery && !QuranSearchLink.isShort(source.q))
            saveParameters(params, {
                replace: true,
                fragment: location.fragment?.(),
            });
        if (
            restoreQuery &&
            vm.isSearchDone &&
            location.fragment?.() === 'main-container'
        )
            scrollToResults();
        onChange();
    };

    vm.startNewQuery = function () {
        vm.restoreLocation({}, true);
        location.write({}, { fragment: '' });
    };

    vm.useExample = function (query) {
        const params = { s: query };
        vm.restoreLocation({ q: QuranSearchLink.encode(params) }, true);
        if (!vm.hasInputError) {
            saveParameters(params, { fragment: 'main-container' });
            scrollToResults();
        }
    };

    vm.loadPreset = function (name) {
        function part(type, value, extra) {
            return Object.assign(
                QuranQueryBuilder.create(type, value),
                extra || {},
            );
        }
        var presets = {
            crossAyah: [
                part('text', 'العالمين', { matchMode: 'whole' }),
                part('ayahBreak'),
                part('text', 'الرحمن', { matchMode: 'whole' }),
            ],
            exclusion: [
                part('text', 'علم'),
                part('exclude', '', {
                    scope: 'word',
                    matchMode: 'ends',
                    choices: [{ value: 'ون' }],
                }),
            ],
            capture: [
                part('context', 'ولكن', { count: 3, direction: 'after' }),
            ],
        };
        if (!presets[name]) return;
        vm.queryBlocks = presets[name];
        vm.queryBlocks.forEach(function (block) {
            block.id = ++nextBlockId;
        });
        vm.savedQueryOnly = false;
        vm.reference = { ayah: null, surah: null };
        vm.searchConfig = {
            searchFromBeginning: false,
            searchOnEnd: false,
            excludePartOfWords: false,
            wordMatch: 'contains',
        };
        vm.shouldRemoveLastHarakah = false;
        vm.searchButtonClicked();
    };

    vm.exportAyat = function (format) {
        const rows = QuranResults.ayahRows(
            vm.filteredAyat,
            all_suwar,
            publicBaseUrl(),
        );
        if (format === 'word')
            download(ayatDocument(rows), DOCX_TYPE, 'quran-ayat.docx');
        else download(ayatWorkbook(rows), XLSX_TYPE, 'quran-ayat.xlsx');
    };

    vm.exportFrequencies = function () {
        download(
            QuranResults.csv(
                QuranResults.frequencyRows(
                    vm.filteredAyat,
                    all_suwar,
                    publicBaseUrl(),
                ),
            ),
            'text/csv;charset=utf-8',
            'quran-frequencies.csv',
        );
    };

    /** Root parts report their loading here, so that one press on search is enough. */
    vm.trackPart = function (work) {
        pendingParts.add(work);
        const settled = function () {
            pendingParts.delete(work);
            if (vm.searchWaiting && !pendingParts.size)
                notify(vm.searchButtonClicked);
        };
        work.then(settled, settled);
    };

    vm.searchButtonClicked = () => search('');

    function search(request) {
        vm.assistantUndo = null;
        vm.searchWaiting = false;
        if (vm.savedQueryOnly) return;
        if (pendingParts.size) {
            vm.builderError = '';
            vm.searchWaiting = true;
            return;
        }
        var compiled = QuranQueryBuilder.compile(vm.queryBlocks);
        vm.builderError = compiled.error || '';
        if (compiled.error) return;
        if (
            vm.reference.ayah !== null &&
            vm.reference.ayah !== LAST_AYAH &&
            (!Number.isInteger(vm.reference.ayah) ||
                vm.reference.ayah < 1 ||
                vm.reference.ayah > 286)
        ) {
            vm.builderError = 'اختر رقم آية صحيحاً من 1 إلى 286.';
            return;
        }
        vm.userSearchQuery = compiled.query;
        vm.searchRequest = request;
        setConditions(compiled);
        // Search explicitly even when the URL has not changed (for example,
        // after editing and restoring the same blocks).
        vm.useResults = {};
        vm.useSuwar = {};
        startSearchingByEnteredText(compiled.query);
        vm.queryEdited = false;
        clearSharing();
        var blocks = vm.queryBlocks.map(function (block) {
            return {
                type: block.type,
                value: block.value,
                join: block.join,
                mark: block.mark,
                shadda: block.shadda,
                letterMode: block.letterMode,
                repetition: block.repetition,
                count: block.count,
                direction: block.direction,
                endValue: block.endValue,
                matchMode: block.matchMode,
                symbol: block.symbol,
                symbolMode: block.symbolMode,
                minCount: block.minCount,
                maxCount: block.maxCount,
                letterOptional: block.letterOptional,
                gapMode: block.gapMode,
                gapCount: block.gapCount,
                gapMin: block.gapMin,
                gapMax: block.gapMax,
                order: block.order,
                scope: block.scope,
                ayahMode: QuranQueryBuilder.isAnywhereBreak(block) ? block.ayahMode : undefined,
                root: block.type === 'root' ? block.root : undefined,
                group: block.type === 'related' ? block.group : undefined,
                lemmas: ['root', 'related'].includes(block.type) ? block.lemmas : undefined,
                query: ['root', 'related'].includes(block.type) ? block.query : undefined,
                roots: block.type === 'allRoots' ? block.roots.map(QuranQueryBuilder.rootEntry) : undefined,
                rootWords:
                    block.type !== 'root' && Array.isArray(block.rootWords) && block.rootWords.length
                        ? block.rootWords.map(function (entry) {
                              return Object.assign({}, entry);
                          })
                        : undefined,
                choices: ['alternatives', 'exclude'].includes(block.type)
                    ? block.choices.map(function (choice) {
                          return { value: choice.value };
                      })
                    : undefined,
            };
        });
        saveParameters(
            {
                ayah: vm.reference.ayah || undefined,
                surah: vm.reference.surah || undefined,
                s: compiled.query,
                qb: JSON.stringify(blocks),
                remove_harakah: vm.shouldRemoveLastHarakah,
                search_only_from_beginning: vm.searchConfig.searchFromBeginning,
                search_only_on_end: vm.searchConfig.searchOnEnd,
                exclude_part_of_words: vm.searchConfig.excludePartOfWords,
                word_match: vm.searchConfig.wordMatch,
                request: request || undefined,
            },
            { fragment: 'main-container' },
        );
        scrollToResults();
    }

    vm.updateUrl = () =>
        saveParameters(currentSearchParameters(), {
            fragment: location.fragment?.(),
        });
    vm.copySearchLink = function () {
        var params = currentSearchParameters();
        vm.shareUrl =
            publicBaseUrl() + '#!/search?q=' + QuranSearchLink.encode(params);
        vm.copyLinkStatus = '';
        function fallback() {
            var input = browser.document?.getElementById('saved-search-link');
            if (input) {
                input.focus();
                input.select();
                try {
                    if (browser.document?.execCommand('copy')) {
                        vm.copyLinkStatus = 'تم نسخ الرابط';
                        return;
                    }
                } catch (error) {
                    /* Keep the selected URL available for manual copy. */
                }
            }
            vm.copyLinkStatus = 'حدد الرابط وانسخه لفتح البحث نفسه';
        }
        if (
            browser.navigator.clipboard &&
            browser.navigator.clipboard.writeText
        ) {
            browser.navigator.clipboard.writeText(vm.shareUrl).then(
                function () {
                    notify(function () {
                        vm.copyLinkStatus = 'تم نسخ الرابط';
                    });
                },
                function () {
                    later(fallback, 0);
                },
            );
        } else later(fallback, 0);
    };

    vm.destroy = function () {
        destroyed = true;
        browser.removeEventListener?.('storage', onLibraryStorage);
    };

    vm.restoreLocation();
    return vm;
}
