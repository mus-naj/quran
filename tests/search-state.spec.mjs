import { readFile } from 'node:fs/promises';
import {
    all_ayat,
    all_suwar,
    getRegexPatternForString,
    QuranQueryBuilder,
    QuranResults,
    QuranSearchBlocks,
    QuranSearchLink,
} from '../src/app/core/quran-engine.mjs';
import { QuranRoots } from '../src/app/core/quran-roots.mjs';
import { createSearchState } from '../src/app/search/search-state.mjs';
import {
    createLibraryStore,
    QuranLibraryData,
} from '../src/app/search/search-library.mjs';

function createLocation(initial = {}, initialFragment = '') {
    let params = { ...initial },
        fragment = initialFragment;
    return {
        read: () => ({ ...params }),
        write(next, options = {}) {
            params = { ...next };
            if (options.fragment !== undefined) fragment = options.fragment;
        },
        fragment: () => fragment,
        baseUrl: () => 'https://example.test/quran/',
    };
}

function createBrowser() {
    const values = new Map();
    return {
        Blob,
        localStorage: {
            getItem: (key) => values.get(key) ?? null,
            setItem: (key, value) => values.set(key, value),
        },
        setTimeout: () => {},
        navigator: {},
    };
}

function initState(
    location = createLocation(),
    browser = createBrowser(),
    ayat,
) {
    return createSearchState({ location, window: browser, ayat });
}

describe('Legacy query frequencies', function () {
    let vm;
    beforeEach(function () {
        vm = initState();
    });
    afterEach(function () {
        vm.destroy();
    });

    function occurrences() {
        return Object.values(vm.countedAyahAttributes.matched).reduce(
            (total, count) => total + count,
            0,
        );
    }

    it('exposes the fatha constant', function () {
        expect(vm.FATHA).toBe('\u064E');
    });

    it('honors final vowels with the wildcard in Allah', function () {
        vm.restoreLocation({ s: 'الله*' });
        expect(vm.isSearchDone).toBeTrue();
        expect(vm.resultsGroup.length).toBe(6);
        expect(vm.resultsGroup[0]).toBe('اللَّهِ');
        expect(vm.resultsGroup[1]).toBe('اللَّهُ');
        expect(vm.countedAyahAttributes.matched['اللَّهِ']).toBe(978);
        expect(vm.countedAyahAttributes.matched['اللَّهُ']).toBe(978);
    });

    it('counts distinct and total letters plus harakat', function () {
        vm.restoreLocation({ s: '_' });
        expect(vm.isSearchDone).toBeTrue();
        expect(vm.resultsGroup.length).toBe(354);
        expect(occurrences()).toBe(330709);
    });

    it('counts distinct and total words', function () {
        vm.restoreLocation({ s: '.' });
        expect(vm.isSearchDone).toBeTrue();
        expect(vm.resultsGroup.length).toBe(17619);
        expect(occurrences()).toBe(77797);
    });

    it('counts distinct and total complete ayat', function () {
        vm.restoreLocation({
            s: '..',
            search_only_from_beginning: true,
            search_only_on_end: true,
        });
        expect(vm.isSearchDone).toBeTrue();
        expect(vm.resultsGroup.length).toBe(6057);
        expect(occurrences()).toBe(6236);
    });
});

describe('Query builder search integration', function () {
    let vm, location;
    beforeEach(function () {
        location = createLocation();
        vm = initState(location);
    });
    afterEach(function () {
        vm.destroy();
    });

    it('searches the Quran from blocks and saves their structure in the URL', function () {
        vm.queryBlocks = [
            QuranQueryBuilder.create('text', 'الله'),
            QuranQueryBuilder.create('optional'),
        ];
        vm.searchButtonClicked();

        expect(vm.resultsGroup.length).toBe(6);
        expect(vm.countedAyahAttributes.matched['اللَّهِ']).toBe(978);
        expect(QuranSearchLink.parameters(location.read()).s).toBe('الله*');
        expect(
            JSON.parse(QuranSearchLink.parameters(location.read()).qb)[1].type,
        ).toBe('letters');
        expect(
            JSON.parse(QuranSearchLink.parameters(location.read()).qb)[1]
                .repetition,
        ).toBe('zeroOrMore');
    });

    it('keeps the last results and URL intact when an edited block is invalid', function () {
        vm.queryBlocks = [QuranQueryBuilder.create('text', 'الله')];
        vm.searchButtonClicked();

        var query = QuranSearchLink.parameters(location.read()).s;
        var results = vm.resultsGroup.slice();
        vm.queryBlocks[0].value = '[';
        vm.builderChanged();
        vm.searchButtonClicked();

        expect(vm.builderError).toBeTruthy();
        expect(vm.queryEdited).toBeTrue();
        expect(QuranSearchLink.parameters(location.read()).s).toBe(query);
        expect(vm.resultsGroup).toEqual(results);
    });
    it('saves independent text rules and applies them to the real Quran search', function () {
        var text = QuranQueryBuilder.create('text', 'علم');
        text.matchMode = 'whole';
        vm.queryBlocks = [text];
        vm.searchButtonClicked();

        expect(vm.filteredAyat.length).toBe(58);
        expect(
            JSON.parse(QuranSearchLink.parameters(location.read()).qb)[0]
                .matchMode,
        ).toBe('whole');
    });

    it('saves symbol capture settings and returns captured words rather than the symbol', function () {
        var symbol = QuranQueryBuilder.create('symbol');
        symbol.symbol = 'ۘ';
        symbol.symbolMode = 'before';
        symbol.count = 2;
        vm.queryBlocks = [symbol];
        vm.searchButtonClicked();

        expect(vm.resultsGroup.length).toBeGreaterThan(0);
        expect(
            vm.resultsGroup.every(function (result) {
                return result.includes(' ') && !result.includes('ۘ');
            }),
        ).toBeTrue();
        var stored = JSON.parse(
            QuranSearchLink.parameters(location.read()).qb,
        )[0];
        expect(stored.symbol).toBe('ۘ');
        expect(stored.symbolMode).toBe('before');
        expect(stored.count).toBe(2);
    });
});

describe('Exclusion scopes, counts and highlights', function () {
    let vm, location, browser, ayat;
    function part(type, value, options) {
        return Object.assign(
            QuranQueryBuilder.create(type, value),
            options || {},
        );
    }
    function run(blocks) {
        vm.queryBlocks = blocks;
        vm.searchButtonClicked();
    }
    function ids() {
        return vm.foundAyat.map(function (ayah) {
            return ayah.ID;
        });
    }
    beforeEach(function () {
        location = createLocation();
        browser = createBrowser();
        ayat = [
            ' قَالَ مُوسَىٰ وَقَالَ فِرْعَوْنُ ',
            ' قَالَ مُوسَىٰ ',
            ' قَالَ عِيسَىٰ ',
            ' هُمْ يَعْلَمُونَ وَاللهُ يَعْلَمُ ',
            ' اللَّهُ لَا يَعْلَمُونَ وَاللَّهُ لَا يَعْلَمُ ',
            ' قَالَ فِرْعَوْنُ مُوسَىٰ ',
            ' هُمْ يَعْلَمُونَ ',
        ].map(function (text, i) {
            return { ID: i + 1, sura_id: 1, verse_id: i + 1, text: text };
        });
        vm = initState(location, browser, ayat);
    });
    afterEach(function () {
        vm.destroy();
    });
    it('excludes whole verses even when the forbidden word precedes the positive match', function () {
        var choices = part('alternatives', '', {
            choices: [{ value: 'موسى' }, { value: 'عيسى' }],
        });
        run([choices]);
        expect(ids()).toEqual([1, 2, 3, 6]);
        run([choices, part('exclude', '', { choices: [{ value: 'فرعون' }] })]);
        expect(ids()).toEqual([2, 3]);
        expect(vm.resultsGroup.length).toBe(2);
    });
    it('checks the full enclosing word when the positive match is only a substring', function () {
        run([
            part('text', 'علم'),
            part('exclude', '', {
                scope: 'word',
                matchMode: 'ends',
                choices: [{ value: 'ون' }],
            }),
        ]);
        expect(ids()).toEqual([4, 5]);
        var verse = vm.foundAyat[0];
        expect(verse.matched.length).toBe(1);
        expect(
            (verse.text_with_highlight.match(/class='highlightedText'/g) || [])
                .length,
        ).toBe(1);
        expect(verse.text_with_highlight).toContain('يَعْلَمُونَ');
        expect(
            vm.foundAyat.some(function (ayah) {
                return ayah.ID === 7;
            }),
        ).toBeFalse();
    });
    it('filters captured results individually while keeping allowed results in the same verse', function () {
        run([
            part('context', 'الله', { count: 2 }),
            part('exclude', '', {
                scope: 'word',
                matchMode: 'ends',
                choices: [{ value: 'ون' }],
            }),
        ]);
        expect(ids()).toEqual([5]);
        expect(vm.resultsGroup).toEqual(['لَا يَعْلَمُ']);
        expect(
            (
                vm.foundAyat[0].text_with_highlight.match(
                    /class='highlightedText'/g,
                ) || []
            ).length,
        ).toBe(1);
    });
    it('refreshes visible result groups when only an exclusion changes', function () {
        var positive = part('alternatives', '', {
            choices: [{ value: 'موسى' }, { value: 'عيسى' }],
        });
        run([positive]);
        expect(vm.resultsGroup.length).toBe(2);
        run([positive, part('exclude', '', { choices: [{ value: 'عيسى' }] })]);
        expect(vm.resultsGroup).toEqual(['مُوسَىٰ']);
        expect(vm.filteredAyat.length).toBe(3);
    });

    it('restores exclusion rules from saved query blocks and clears them when removed', function () {
        var positive = part('alternatives', '', {
            choices: [{ value: 'موسى' }, { value: 'عيسى' }],
        });
        run([positive, part('exclude', '', { choices: [{ value: 'فرعون' }] })]);
        vm.destroy();
        vm = initState(location, browser, ayat);
        expect(ids()).toEqual([2, 3]);
        expect(vm.queryExclusions.length).toBe(1);
        expect(
            JSON.parse(QuranSearchLink.parameters(location.read()).qb)[1]
                .choices[0].value,
        ).toBe('فرعون');
        run([positive]);
        expect(ids()).toEqual([1, 2, 3, 6]);
        expect(vm.queryExclusions).toEqual([]);
    });
});

describe('Cross-ayah searches', function () {
    let vm, location, browser, ayat;
    function part(type, value, extra) {
        return Object.assign(
            QuranQueryBuilder.create(type, value),
            extra || {},
        );
    }
    function query() {
        return [
            part('text', 'العالمين', { matchMode: 'whole' }),
            part('ayahBreak'),
            part('text', 'الرحمن', { matchMode: 'whole' }),
        ];
    }
    function run(blocks) {
        vm.queryBlocks = blocks;
        vm.searchButtonClicked();
    }
    beforeEach(function () {
        location = createLocation();
        browser = createBrowser();
        ayat = [
            { ID: 1, sura_id: 1, verse_id: 1, text: ' رب العالمين ۚ ' },
            { ID: 2, sura_id: 1, verse_id: 2, text: ' الرحمن الرحيم ' },
            { ID: 3, sura_id: 1, verse_id: 3, text: ' العالمين ' },
            { ID: 4, sura_id: 2, verse_id: 1, text: ' الرحمن ' },
            { ID: 5, sura_id: 2, verse_id: 2, text: ' العالمين ' },
            { ID: 6, sura_id: 2, verse_id: 3, text: ' الرحمن الرحيم ' },
        ];
        vm = initState(location, browser, ayat);
    });
    afterEach(function () {
        vm.destroy();
    });
    it('requires searchable parts on both sides of each separator', function () {
        [
            [part('ayahBreak')],
            [part('ayahBreak'), part('text', 'رب')],
            [part('text', 'رب'), part('ayahBreak')],
            [
                part('text', 'رب'),
                part('ayahBreak'),
                part('ayahBreak'),
                part('text', 'رب'),
            ],
        ].forEach(function (blocks) {
            expect(QuranQueryBuilder.compile(blocks).error).toBeTruthy();
        });
    });
    it('matches consecutive ayat with pause marks but never crosses a surah', function () {
        run(query());
        expect(
            vm.foundAyat.map(function (item) {
                return item.ID;
            }),
        ).toEqual([1, 5]);
        expect(vm.foundAyat[0].ayat.length).toBe(2);
        expect(vm.distinctAyahCount).toBe(4);
        expect(vm.resultsGroup.join('')).not.toContain('\uE004');
        vm.foundAyat[0].ayat.forEach(function (ayah) {
            expect(ayah.text_with_highlight).toContain(
                "class='highlightedText'",
            );
            expect(ayah.text_with_highlight.replace(/<[^>]*>/g, '')).toBe(
                ayah.text,
            );
        });
    });
    it('keeps ordinary phrases and word wildcards inside a single ayah', function () {
        run([part('text', 'العالمين الرحمن')]);
        expect(vm.foundAyat.length).toBe(0);
        run([part('text', 'العالمين'), part('words'), part('text', 'الرحيم')]);
        expect(vm.foundAyat.length).toBe(0);
    });
    it('uses the reference number as the starting ayah and restores saved blocks and filters', function () {
        vm.reference = { ayah: 2, surah: 2 };
        run(query());
        expect(
            vm.foundAyat.map(function (item) {
                return item.ID;
            }),
        ).toEqual([5]);
        vm.destroy();
        vm = initState(location, browser, ayat);
        expect(vm.queryBlocks[1].type).toBe('ayahBreak');
        expect(vm.reference).toEqual({ ayah: 2, surah: 2 });
        expect(vm.foundAyat[0].ID).toBe(5);
        run([part('text', 'الرحمن')]);
        expect(vm.foundAyat.length).toBe(0);
    });
    it('counts overlapping groups as groups and distinct ayat separately', function () {
        vm.destroy();
        const overlapping = [1, 2, 3].map(function (id) {
            return { ID: id, sura_id: 1, verse_id: id, text: ' رب ' };
        });
        vm = initState(location, browser, overlapping);
        run([part('text', 'رب'), part('ayahBreak'), part('text', 'رب')]);
        expect(vm.filteredAyat.length).toBe(2);
        expect(vm.distinctAyahCount).toBe(3);
        run([
            part('text', 'رب'),
            part('ayahBreak'),
            part('text', 'رب'),
            part('ayahBreak'),
            part('text', 'رب'),
        ]);
        expect(vm.filteredAyat.length).toBe(1);
        expect(vm.distinctAyahCount).toBe(3);
    });
    it('preserves capture frequency, highlight offsets and result filtering', function () {
        run([part('text', 'العالمين'), part('ayahBreak'), part('capture')]);
        expect(vm.countedAyahAttributes.matched['الرحمن']).toBe(2);
        expect(vm.foundAyat[0].ayat[1].text_with_highlight).toContain(
            'الرحمن</span>',
        );
        vm.useResults = { الرحمن: true };
        vm.filtersChanged();
        expect(vm.filteredAyat.length).toBe(2);
        vm.useSuwar = { 2: true };
        vm.filtersChanged();
        expect(vm.filteredAyat.length).toBe(1);
        expect(vm.distinctAyahCount).toBe(2);
    });
    it('excludes groups if any involved ayah contains a verse exclusion', function () {
        run(
            query().concat([
                part('exclude', '', { choices: [{ value: 'رب' }] }),
            ]),
        );
        expect(
            vm.foundAyat.map(function (item) {
                return item.ID;
            }),
        ).toEqual([5]);
        run(
            query().concat([
                part('exclude', '', { choices: [{ value: 'الرحيم' }] }),
            ]),
        );
        expect(vm.foundAyat.length).toBe(0);
    });
    it('applies full enclosing word exclusions to captured substrings after the boundary', function () {
        run([
            part('text', 'العالمين'),
            part('ayahBreak'),
            part('capture'),
            part('exclude', '', {
                scope: 'word',
                choices: [{ value: 'الرحمن' }],
            }),
        ]);
        expect(vm.foundAyat.length).toBe(0);
    });
    it('copies a fully escaped URL that restores cross-ayah settings and active filters', function () {
        vm.reference = { ayah: 1, surah: 1 };
        run(query());
        vm.useResults = {};
        vm.useResults[vm.resultsGroup[0]] = true;
        vm.useSuwar = { 1: true };
        vm.filtersChanged();
        vm.copySearchLink();
        var copied = vm.shareUrl;
        expect(copied).toMatch(/#!\/search\?q=v1\.[A-Za-z0-9_-]+$/);
        expect(copied).not.toMatch(/[\u0600-\u06ff\uE004\s<>"{}]/);
        var params = {};
        copied
            .split('?')[1]
            .split('&')
            .forEach(function (pair) {
                var parts = pair.split('=');
                params[decodeURIComponent(parts[0])] = decodeURIComponent(
                    parts[1],
                );
            });
        params = QuranSearchLink.parameters(params);
        expect(JSON.parse(params.qb)[1].type).toBe('ayahBreak');
        expect(params.filter_results).toBe(vm.resultsGroup[0]);
        vm.destroy();
        location.write(params);
        vm = initState(location, browser, ayat);
        expect(vm.filteredAyat.length).toBe(1);
        expect(
            vm.foundAyat[0].ayat.map(function (ayah) {
                return ayah.ID;
            }),
        ).toEqual([1, 2]);
        expect(vm.reference).toEqual({ ayah: 1, surah: 1 });
    });
});

describe('Legacy structure migration', function () {
    it('loads the reported old ولكن URL and restores the same results from its new URL', function () {
        const block = QuranQueryBuilder.create('context', 'ولكن');
        block.count = 3;
        const old = {
            s: 'ولكن (. . .) ',
            qb: JSON.stringify([block]),
            word_match: 'contains',
            filter_results: '',
            filter_suwar: '',
        };
        const location = createLocation(old, 'main-container');
        let vm = initState(location);
        expect(location.read().q).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
        expect(location.read().qb).toBeUndefined();
        expect(location.fragment()).toBe('main-container');
        expect(vm.queryBlocks[0].type).toBe('context');
        expect(vm.queryBlocks[0].count).toBe(3);
        expect(vm.savedQueryOnly).toBeFalse();
        const counts = { ...vm.countedAyahAttributes.matched };
        expect(vm.filteredAyat.length).toBeGreaterThan(0);
        vm.destroy();
        vm = initState(location);
        expect({ ...vm.countedAyahAttributes.matched }).toEqual(counts);
        expect(vm.queryBlocks[0].value).toBe('ولكن');
        vm.destroy();
    });

    it('keeps draft edits on the navigation echo and restores an earlier query on Back', function () {
        const location = createLocation({ s: 'الرحمن' });
        const vm = initState(location);
        const earlier = location.read();
        vm.loadPreset('capture');
        vm.queryBlocks[0].value = 'قَوْمٌ';
        vm.builderChanged();
        vm.restoreLocation();
        expect(vm.queryBlocks[0].value).toBe('قَوْمٌ');
        expect(vm.queryEdited).toBeTrue();
        location.write(earlier);
        vm.restoreLocation();
        expect(vm.queryBlocks[0].value).toBe('الرحمن');
        expect(vm.queryEdited).toBeFalse();
        expect(vm.isSearchDone).toBeTrue();
        vm.destroy();
    });
});

describe('Ready-made search examples', function () {
    it('loads editable examples, saves their blocks, and gives capture and cross-ayah counts', function () {
        const vm = initState();
        vm.loadPreset('crossAyah');
        expect(vm.resultsCrossAyah).toBeTrue();
        expect(vm.resultStats.groups).toBeGreaterThan(0);
        expect(vm.queryBlocks[1].type).toBe('ayahBreak');
        vm.loadPreset('capture');
        expect(vm.resultsHaveCaptures).toBeTrue();
        expect(vm.queryBlocks[0].count).toBe(3);
        expect(vm.resultStats.ayat).toBe(102);
        expect(vm.resultStats.distinctValues).toBe(70);
        vm.loadPreset('exclusion');
        expect(vm.queryExclusions.length).toBe(1);
        expect(vm.resultStats.groups).toBeGreaterThan(0);
        vm.useSuwar = { 1: true };
        vm.filtersChanged();
        expect(vm.resultStats).toEqual(QuranResults.summary(vm.filteredAyat));
        vm.destroy();
    });
});

describe('Local search library storage and portable files', function () {
    var store, storage, disk, failWrite;
    function search(name, group, value) {
        var block = QuranQueryBuilder.create('context', value || 'ولكن');
        block.count = 3;
        return {
            name: name || 'بحث',
            group: group || 'عام',
            q: QuranSearchLink.encode({
                s: QuranQueryBuilder.compile([block]).query,
                qb: JSON.stringify([block]),
                ayah: 2,
                surah: 1,
                filter_results: 'قال',
                filter_suwar: '1',
                remove_harakah: true,
            }),
        };
    }
    function file(entries) {
        return JSON.stringify({
            format: QuranLibraryData.format,
            version: 1,
            searches: entries,
        });
    }
    beforeEach(function () {
        disk = {};
        failWrite = false;
        storage = {
            getItem: function (key) {
                return disk[key] || null;
            },
            setItem: function (key, value) {
                if (failWrite) throw new Error('quota');
                disk[key] = value;
            },
        };
        store = createLibraryStore({ localStorage: storage, Blob });
    });
    it('saves Arabic names, groups, structured blocks, captures, reference and active filters', function () {
        var entries = store.save(search('ثلاث كلمات بعد ولكن', 'التدبر'));
        expect(entries.length).toBe(1);
        expect(store.read()[0].name).toBe('ثلاث كلمات بعد ولكن');
        var params = QuranSearchLink.parameters({ q: store.read()[0].q });
        expect(params.filter_results).toBe('قال');
        expect(params.filter_suwar).toBe('1');
        expect(params.ayah).toBe(2);
        expect(params.surah).toBe(1);
        expect(JSON.parse(params.qb)[0].count).toBe(3);
        expect(params.remove_harakah).toBeTrue();
    });
    it('updates identical saves, renames and moves a search, and supports deletion undo', function () {
        var entry = store.save(search())[0];
        store.save(search());
        expect(store.read().length).toBe(1);
        store.edit(entry.id, 'اسم جديد', 'مجموعة جديدة');
        expect(store.read()[0].group).toBe('مجموعة جديدة');
        var removed = store.remove(entry.id);
        expect(store.read()).toEqual([]);
        store.restore(removed);
        store.restore(removed);
        expect(store.read().length).toBe(1);
        expect(store.read()[0].name).toBe('اسم جديد');
    });
    it('exports and imports without replacing existing searches or duplicating identical rows', function () {
        store.save(search('الأول'));
        var portable = QuranLibraryData.export(store.read());
        expect(JSON.parse(portable).searches[0].id).toBeUndefined();
        expect(store.import(portable)).toBe(0);
        expect(store.import(file([search('الثاني'), search('الثاني')]))).toBe(
            1,
        );
        expect(store.read().length).toBe(2);
        // A newer entry from another tab must survive the next mutation.
        var other = JSON.parse(disk[store.key]);
        other.searches.push(
            Object.assign(search('من نافذة أخرى'), { id: 'other-tab' }),
        );
        disk[store.key] = JSON.stringify(other);
        store.save(search('الثالث'));
        expect(store.read().length).toBe(4);
    });
    it('validates the entire import before writing and rejects injected URLs or malformed settings', function () {
        store.save(search('محفوظ'));
        var before = disk[store.key];
        [
            file([
                search('جديد'),
                { name: 'معطوب', group: 'عام', q: 'javascript:alert(1)' },
            ]),
            '{bad',
            JSON.stringify({ format: 'other', version: 1, searches: [] }),
            file([
                Object.assign(search(), {
                    q: QuranSearchLink.encode({
                        s: 'قال',
                        filter_results: true,
                    }),
                }),
            ]),
        ].forEach(function (text) {
            expect(function () {
                store.import(text);
            }).toThrow();
            expect(disk[store.key]).toBe(before);
        });
        var safe = QuranLibraryData.entry(
            Object.assign(search(), {
                q: QuranSearchLink.encode({
                    s: 'قال',
                    destination: 'https://bad.example',
                }),
            }),
        );
        expect(
            QuranSearchLink.parameters({ q: safe.q }).destination,
        ).toBeUndefined();
    });
    it('keeps persisted data intact when storage is blocked or full', function () {
        store.save(search());
        var before = disk[store.key];
        failWrite = true;
        expect(function () {
            store.save(search('جديد'));
        }).toThrow();
        expect(disk[store.key]).toBe(before);
        expect(function () {
            store.remove(store.read()[0].id);
        }).toThrow();
        expect(disk[store.key]).toBe(before);
        disk[store.key] = '{broken';
        expect(function () {
            store.read();
        }).toThrow();
        expect(disk[store.key]).toBe('{broken');
    });
    it('enforces limits on entries and imported files without partial additions', function () {
        var entries = Array.from({ length: 201 }, function (_, i) {
            return search(String(i));
        });
        expect(function () {
            store.import(file(entries));
        }).toThrow();
        expect(store.read()).toEqual([]);
    });
});

describe('Library and inline ayah context', function () {
    let vm, location, browser, ayat;
    beforeEach(function () {
        location = createLocation();
        browser = createBrowser();
        ayat = [
            { sura_id: 1, verse_id: 1, text: ' الحمد لله ' },
            { sura_id: 1, verse_id: 2, text: ' رب العالمين ' },
            { sura_id: 1, verse_id: 3, text: ' الرحمن الرحيم ' },
            { sura_id: 1, verse_id: 4, text: ' مالك يوم الدين ' },
            { sura_id: 2, verse_id: 1, text: ' رب العالمين ' },
        ];
        vm = initState(location, browser, ayat);
    });
    afterEach(function () {
        vm.destroy();
    });
    it('saves and restores a cross-ayah search with current filters after a controller reload', function () {
        vm.loadPreset('crossAyah');
        vm.useSuwar = { 1: true };
        vm.libraryForm.name = 'عبر آيتين';
        vm.libraryForm.group = 'السياق';
        vm.saveToLibrary();
        expect(vm.libraryEntries.length).toBe(1);
        var saved = vm.libraryEntries[0];
        vm.destroy();
        vm = initState(location, browser, ayat);
        expect(vm.libraryEntries[0].name).toBe('عبر آيتين');
        vm.openLibrarySearch(saved);
        vm.destroy();
        vm = initState(location, browser, ayat);
        expect(vm.queryBlocks[1].type).toBe('ayahBreak');
        expect(vm.useSuwar['1']).toBeTrue();
        expect(vm.filteredAyat.length).toBe(1);
    });
    it('does not save stale search settings when blocks have been edited', function () {
        vm.loadPreset('crossAyah');
        vm.builderChanged();
        vm.libraryForm.name = 'غير منفذ';
        vm.saveToLibrary();
        expect(vm.libraryEntries.length).toBe(0);
        expect(vm.libraryStatus).toContain('نفّذ البحث');
    });
    it('shows context outside the full matched group and keeps matching data and CSV unchanged', function () {
        vm.loadPreset('crossAyah');
        var group = vm.foundAyat[0];
        var stats = structuredClone(vm.resultStats),
            csv = QuranResults.csv(
                QuranResults.ayahRows(vm.filteredAyat, all_suwar, ''),
            );
        expect(vm.contextAyah(group, 'before').verse_id).toBe(1);
        expect(vm.contextAyah(group, 'after').verse_id).toBe(4);
        vm.toggleResultContext(group, 'before');
        vm.toggleResultContext(group, 'after');
        expect(group.showPrevious).toBeTrue();
        expect(group.showNext).toBeTrue();
        expect(group.ayat.length).toBe(2);
        expect(vm.resultStats).toEqual(stats);
        expect(
            QuranResults.csv(
                QuranResults.ayahRows(vm.filteredAyat, all_suwar, ''),
            ),
        ).toBe(csv);
        vm.toggleResultContext(group, 'before');
        expect(group.showPrevious).toBeFalse();
    });
    it('never wraps context to a different surah at either edge', function () {
        var first = { ayat: [ayat[0]] },
            last = { ayat: [ayat[3]] },
            nextSurah = { ayat: [ayat[4]] };
        expect(vm.contextAyah(first, 'before')).toBeUndefined();
        expect(vm.contextAyah(last, 'after')).toBeUndefined();
        expect(vm.contextAyah(nextSurah, 'before')).toBeUndefined();
        vm.toggleResultContext(last, 'after');
        expect(last.showNext).toBeUndefined();
    });
    it('lets users rename, regroup, cancel edits, filter groups and undo removal', function () {
        vm.loadPreset('crossAyah');
        vm.libraryForm.name = 'أول';
        vm.saveToLibrary();
        vm.editLibrarySearch(vm.libraryEntries[0]);
        vm.libraryEdit.name = 'ثان';
        vm.libraryEdit.group = 'تدبر';
        vm.applyLibraryEdit();
        expect(vm.libraryEntries[0].name).toBe('ثان');
        vm.libraryForm.filter = 'تدبر';
        expect(vm.libraryMatchesGroup(vm.libraryEntries[0])).toBeTrue();
        vm.editLibrarySearch(vm.libraryEntries[0]);
        vm.cancelLibraryEdit();
        expect(vm.libraryEdit).toBeNull();
        vm.removeLibrarySearch(vm.libraryEntries[0]);
        expect(vm.libraryEntries.length).toBe(0);
        vm.undoLibraryRemove();
        expect(vm.libraryEntries[0].group).toBe('تدبر');
    });
});
describe('Applying an assistant proposal to the existing builder', function () {
    let vm, location;
    beforeEach(function () {
        location = createLocation();
        vm = initState(location);
    });
    afterEach(function () {
        vm.destroy();
    });
    function plan(blocks, reference) {
        return {
            status: 'suggestion',
            blocks: blocks,
            reference: reference || { ayah: null, surah: null },
        };
    }
    it('does not execute a search or change the saved link until the user searches', function () {
        var before = structuredClone(location.read());
        spyOn(vm, 'searchButtonClicked').and.callThrough();
        expect(
            vm.applyAssistantProposal(
                plan([QuranQueryBuilder.create('context', 'ولكن')]),
            ),
        ).toBe(true);
        expect(vm.searchButtonClicked).not.toHaveBeenCalled();
        expect(location.read()).toEqual(before);
        expect(vm.queryEdited).toBe(true);
    });
    it('searches at once for a typed request and keeps it in the link', function () {
        expect(vm.searchProposal(plan([QuranQueryBuilder.create('text', 'رحمة')]), 'رحمة')).toBe(true);
        expect(vm.isSearchDone).toBe(true);
        expect(vm.foundAyat.length).toBeGreaterThan(0);
        expect(vm.queryEdited).toBe(false);
        expect(vm.assistantUndo).toBeNull();
        expect(QuranSearchLink.parameters(location.read()).request).toBe('رحمة');
        var link = structuredClone(location.read());
        vm.startNewQuery();
        expect(vm.searchRequest).toBe('');
        vm.restoreLocation(link, true);
        expect(vm.searchRequest).toBe('رحمة');
        vm.searchButtonClicked();
        expect(vm.searchRequest).toBe('');
        expect(vm.searchProposal(plan([]), 'رحمة')).toBe(false);
    });
    it('can bring back parts that were edited by hand but not searched for', function () {
        vm.queryBlocks = [QuranQueryBuilder.create('text', 'الله')];
        vm.builderChanged();
        vm.searchProposal(plan([QuranQueryBuilder.create('text', 'نور')]), 'نور');
        vm.undoAssistantProposal();
        expect(vm.queryBlocks[0].value).toBe('الله');
        expect(vm.queryEdited).toBe(true);
    });
    it('preserves exact quoted text and independent matching settings', function () {
        var block = QuranQueryBuilder.create('text', 'عَلِمَ');
        block.matchMode = 'whole';
        vm.applyAssistantProposal(plan([block]));
        expect(vm.queryBlocks[0].value).toBe('عَلِمَ');
        expect(vm.queryBlocks[0].matchMode).toBe('whole');
        expect(vm.searchConfig.wordMatch).toBe('contains');
    });
    it('restores previous blocks, reference and configuration with undo', function () {
        vm.queryBlocks = [QuranQueryBuilder.create('text', 'الله')];
        vm.reference = { surah: 2, ayah: 255 };
        vm.searchConfig.wordMatch = 'whole';
        var before = structuredClone(vm.queryBlocks);
        vm.applyAssistantProposal(
            plan([QuranQueryBuilder.create('text', 'نور')]),
        );
        vm.undoAssistantProposal();
        expect(vm.queryBlocks).toEqual(before);
        expect(vm.reference).toEqual({ surah: 2, ayah: 255 });
        expect(vm.searchConfig.wordMatch).toBe('whole');
    });
    it('cannot undo over later manual changes', function () {
        vm.applyAssistantProposal(
            plan([QuranQueryBuilder.create('text', 'نور')]),
        );
        vm.queryBlocks[0].value = 'هدى';
        vm.builderChanged();
        vm.undoAssistantProposal();
        expect(vm.queryBlocks[0].value).toBe('هدى');
    });
    it('rejects impossible references and malformed proposals without changing the builder', function () {
        var before = structuredClone(vm.queryBlocks);
        expect(
            vm.applyAssistantProposal(
                plan([QuranQueryBuilder.create('text', 'نور')], {
                    surah: 114,
                    ayah: 7,
                }),
            ),
        ).toBe(false);
        expect(
            vm.applyAssistantProposal(plan([{ type: 'text', value: '.*' }])),
        ).toBe(false);
        expect(vm.queryBlocks).toEqual(before);
    });
    it('uses the existing saved-link serializer for applied reference and cross-ayah queries', function () {
        var blocks = [
            QuranQueryBuilder.create('text', 'العالمين'),
            QuranQueryBuilder.create('ayahBreak'),
            QuranQueryBuilder.create('text', 'الرحمن'),
        ];
        vm.applyAssistantProposal(plan(blocks, { surah: 1, ayah: 2 }));
        vm.searchButtonClicked();
        var saved = QuranSearchLink.parameters(location.read());
        expect(saved.surah).toBe(1);
        expect(saved.ayah).toBe(2);
        expect(JSON.parse(saved.qb)[1].type).toBe('ayahBreak');
        expect(location.read().q).toMatch(/^v1\./);
    });
    it('keeps all three global options through apply, save and undo', function () {
        vm.searchConfig.searchFromBeginning = true;
        vm.searchConfig.searchOnEnd = true;
        vm.shouldRemoveLastHarakah = true;
        for (var bits = 0; bits < 8; bits++) {
            var candidate = plan([QuranQueryBuilder.create('text', 'الحمد')]);
            candidate.settings = {
                searchFromBeginning: !!(bits & 1),
                searchOnEnd: !!(bits & 2),
                removeLastHarakah: !!(bits & 4),
            };
            expect(vm.applyAssistantProposal(candidate)).toBe(true);
            expect(vm.searchConfig.searchFromBeginning).toBe(
                candidate.settings.searchFromBeginning,
            );
            expect(vm.searchConfig.searchOnEnd).toBe(
                candidate.settings.searchOnEnd,
            );
            expect(vm.shouldRemoveLastHarakah).toBe(
                candidate.settings.removeLastHarakah,
            );
            vm.searchButtonClicked();
            var saved = QuranSearchLink.parameters(location.read());
            expect(saved.search_only_from_beginning).toBe(
                candidate.settings.searchFromBeginning,
            );
            expect(saved.search_only_on_end).toBe(
                candidate.settings.searchOnEnd,
            );
            expect(saved.remove_harakah).toBe(
                candidate.settings.removeLastHarakah,
            );
        }
        var clear = plan([QuranQueryBuilder.create('text', 'نور')]);
        clear.settings = {
            searchFromBeginning: false,
            searchOnEnd: false,
            removeLastHarakah: false,
        };
        vm.applyAssistantProposal(clear);
        vm.undoAssistantProposal();
        expect(vm.searchConfig.searchFromBeginning).toBe(true);
        expect(vm.searchConfig.searchOnEnd).toBe(true);
        expect(vm.shouldRemoveLastHarakah).toBe(true);
    });
    it('applies and saves a whole surah, one ayah number, and whole-search word limits', function () {
        for (var [reference, wordMatch] of [
            [{ surah: 2, ayah: null }, 'whole'],
            [{ surah: null, ayah: 5 }, 'starts'],
            [{ surah: null, ayah: null }, 'ends'],
        ]) {
            var candidate = plan([QuranQueryBuilder.create('text', 'رحم')], reference);
            candidate.settings = { searchFromBeginning: false, searchOnEnd: false, removeLastHarakah: false, wordMatch };
            expect(vm.applyAssistantProposal(candidate)).toBe(true);
            expect(vm.searchConfig.wordMatch).toBe(wordMatch);
            vm.searchButtonClicked();
            var saved = QuranSearchLink.parameters(location.read());
            expect(saved.surah ?? null).toBe(reference.surah);
            expect(saved.ayah ?? null).toBe(reference.ayah);
            expect(vm.reference).toEqual(jasmine.objectContaining(reference));
        }
        var before = structuredClone(vm.queryBlocks);
        for (var wrong of [{ surah: 115, ayah: null }, { surah: null, ayah: 287 }, { surah: 0, ayah: null }])
            expect(vm.applyAssistantProposal(plan([QuranQueryBuilder.create('text', 'نور')], wrong))).toBe(false);
        var unknown = plan([QuranQueryBuilder.create('text', 'نور')]);
        unknown.settings = { searchFromBeginning: false, searchOnEnd: false, removeLastHarakah: false, wordMatch: 'other' };
        expect(vm.applyAssistantProposal(unknown)).toBe(false);
        expect(vm.queryBlocks).toEqual(before);
    });
    it('finds several parts in one ayah, in any order', function () {
        var bare = (value) => value.replace(/[\u064B-\u0652\u0670]/g, '');
        var key = (ayah) => ayah.sura_id + ':' + ayah.verse_id;
        var part = (value, extra) => Object.assign(QuranQueryBuilder.create('text', value), extra);
        var also = () => QuranSearchBlocks.create('sameAyah');
        var search = (blocks, settings) => {
            var candidate = plan(blocks);
            candidate.settings = Object.assign({ searchFromBeginning: false, searchOnEnd: false, removeLastHarakah: false }, settings);
            expect(vm.applyAssistantProposal(candidate)).toBe(true);
            vm.searchButtonClicked();
            return vm.foundAyat.map(key);
        };
        var having = (...values) => all_ayat.filter((ayah) => values.every((value) => bare(ayah.text).includes(value))).map(key);
        var two = having('رحمة', 'عذاب');
        expect(two.length).toBeGreaterThan(3);
        expect(search([part('رحمة'), also(), part('عذاب')])).toEqual(two);
        expect(vm.resultsCrossAyah).toBe(false);
        expect(vm.isCrossAyah()).toBe(false);
        expect(vm.resultStats.occurrences).toBe(two.length);
        for (var group of vm.foundAyat) {
            expect(group.ayat.length).toBe(1);
            expect(group.ayat[0].text_with_highlight.split('highlightedText').length).toBeGreaterThan(2);
        }
        var link = location.read();
        vm.restoreLocation({}, true);
        vm.restoreLocation(link, true);
        expect(vm.queryBlocks.map((block) => block.type)).toEqual(['text', 'sameAyah', 'text']);
        expect(vm.foundAyat.map(key)).toEqual(two);
        expect(search([part('عذاب'), also(), part('رحمة')])).toEqual(two);
        expect(search([part('رحمة'), also(), part('عذاب'), also(), part('الله')])).toEqual(having('رحمة', 'عذاب', 'الله'));
        // The first part starts the ayah.
        expect(search([part('الله'), also(), part('الأرض')], { searchFromBeginning: true }))
            .toEqual(all_ayat.filter((ayah) => bare(ayah.text).startsWith(' الله') && bare(ayah.text).includes('الأرض')).map(key));
        // Together with the next ayah, on either side.
        var next = Object.assign(QuranQueryBuilder.create('ayahBreak'), { ayahMode: 'anywhere' });
        var followed = (first, second) => all_ayat.filter((ayah, at) => first.includes(key(ayah)) &&
            all_ayat[at + 1]?.sura_id === ayah.sura_id && second.includes(key(all_ayat[at + 1]))).map(key);
        expect(search([part('الله'), also(), part('غفور'), next, part('الذين'), also(), part('الله')]))
            .toEqual(followed(having('الله', 'غفور'), having('الذين', 'الله')));
        // It must stand between two parts.
        for (var wrong of [[also(), part('الله')], [part('الله'), also()], [part('الله'), also(), also(), part('رحمة')], [part('الله'), next, also(), part('رحمة')]])
            expect(QuranSearchBlocks.compile(wrong).error).toContain('ومعه في الآية نفسها');
    });
    it('finds two parts anywhere in two successive ayat', function () {
        var bare = (value) => value.replace(/[\u064B-\u0652\u0670]/g, '');
        var pairs = (first, second) => all_ayat.filter((ayah, at) => {
            var next = all_ayat[at + 1];
            return next?.sura_id === ayah.sura_id && first(bare(ayah.text)) && second(bare(next.text));
        }).map((ayah) => ayah.sura_id + ':' + ayah.verse_id);
        var search = (blocks, settings) => {
            var candidate = plan(blocks);
            candidate.settings = Object.assign({ searchFromBeginning: false, searchOnEnd: false, removeLastHarakah: false }, settings);
            expect(vm.applyAssistantProposal(candidate)).toBe(true);
            vm.searchButtonClicked();
            return vm.foundAyat.map((group) => group.sura_id + ':' + group.verse_id);
        };
        var next = Object.assign(QuranQueryBuilder.create('ayahBreak'), { ayahMode: 'anywhere' });
        var part = (type, value, extra) => Object.assign(QuranQueryBuilder.create(type, value), extra);
        var expected = pairs((text) => text.includes('غفور'), (text) => text.includes('عذاب'));
        expect(expected.length).toBeGreaterThan(3);
        expect(search([part('text', 'غفور'), next, part('text', 'عذاب')])).toEqual(expected);
        expect(vm.resultsCrossAyah).toBe(true);
        expect(vm.resultStats.occurrences).toBe(expected.length);
        for (var group of vm.foundAyat) {
            expect(group.ayat.length).toBe(2);
            for (var ayah of group.ayat) expect(ayah.text_with_highlight).toContain('<');
        }
        // The saved link opens the same search.
        var link = location.read();
        vm.restoreLocation({}, true);
        vm.restoreLocation(link, true);
        expect(vm.queryBlocks[1].ayahMode).toBe('anywhere');
        expect(vm.foundAyat.length).toBe(expected.length);
        // The start is that of the first ayah, and the end that of the last one.
        expect(search([part('text', 'الله'), next, part('text', 'الله')], { searchFromBeginning: true }))
            .toEqual(pairs((text) => text.startsWith(' الله'), (text) => text.includes('الله')));
        // Collected words stay inside their own ayah.
        expect(search([part('context', 'غفور', { count: 2, direction: 'before' }), next, part('context', 'عذاب', { count: 1, direction: 'after' })]))
            .toEqual(pairs((text) => /\S+ \S+ (?:[ۖ-ۜ۩] )*غفور/.test(text), (text) => /عذاب (?:[ۖ-ۜ۩] )*[^\sۖ-ۜ۩]/.test(text)));
        // Without the choice, the parts must meet at the break.
        expect(search([part('text', 'غفور'), QuranQueryBuilder.create('ayahBreak'), part('text', 'عذاب')]).length).toBeLessThan(expected.length);
        expect(search([part('text', 'غفور'), next, part('text', 'عذاب'), next, part('text', 'الله')]).every((key) => expected.includes(key))).toBe(true);
    });
    it('rejects malformed global settings without replacing the draft', function () {
        var before = structuredClone(vm.queryBlocks),
            candidate = plan([QuranQueryBuilder.create('text', 'نور')]);
        candidate.settings = {
            searchFromBeginning: 'true',
            searchOnEnd: false,
            removeLastHarakah: false,
        };
        expect(vm.applyAssistantProposal(candidate)).toBe(false);
        expect(vm.queryBlocks).toEqual(before);
    });
    it('matches the selected beginning and ending of a real ayah', function () {
        for (var end of [false, true]) {
            var candidate = plan(
                [QuranQueryBuilder.create('text', end ? 'العالمين' : 'الحمد')],
                { surah: 1, ayah: 2 },
            );
            candidate.settings = {
                searchFromBeginning: !end,
                searchOnEnd: end,
                removeLastHarakah: false,
            };
            vm.applyAssistantProposal(candidate);
            vm.searchButtonClicked();

            expect(vm.foundAyat.length).toBe(1);
            expect(vm.foundAyat[0].verse_id).toBe(2);
        }
    });
    it('groups without the last harakah while preserving occurrence counts', function () {
        function run(remove) {
            var candidate = plan([QuranQueryBuilder.create('text', 'علم')]);
            candidate.settings = {
                searchFromBeginning: false,
                searchOnEnd: false,
                removeLastHarakah: remove,
            };
            vm.applyAssistantProposal(candidate);
            vm.searchButtonClicked();

            return {
                groups: Object.keys(vm.countedAyahAttributes.matched).length,
                total: Object.values(vm.countedAyahAttributes.matched).reduce(
                    function (a, b) {
                        return a + b;
                    },
                    0,
                ),
            };
        }
        var original = run(false),
            merged = run(true);
        expect(merged.groups).toBeLessThan(original.groups);
        expect(merged.total).toBe(original.total);
    });
});

describe('Root part of the search builder', function () {
    const query = '(?:(?<= )عِلْمٍ(?= )|(?<= )عِلْمًا(?= ))';
    const rootBlock = (extra = {}) =>
        Object.assign(QuranSearchBlocks.create('root', 'علم'), { root: 'علم', query }, extra);

    it('compiles a root part on its own and next to other parts', function () {
        expect(QuranSearchBlocks.compile([rootBlock()]).query).toBe(query);
        const withText = QuranSearchBlocks.compile([
            QuranSearchBlocks.create('text', 'من'),
            rootBlock(),
        ]);
        expect(withText.query).toBe('من ' + query);
        const withExclusion = QuranSearchBlocks.compile([
            rootBlock(),
            Object.assign(QuranSearchBlocks.create('exclude'), { choices: [{ value: 'الله' }] }),
        ]);
        expect(withExclusion.query).toBe(query);
        expect(withExclusion.exclusions.length).toBe(1);
    });

    it('asks for a root and refuses anything but whole Quran words', function () {
        expect(QuranSearchBlocks.compile([QuranSearchBlocks.create('root')]).error).toContain('جذراً');
        expect(QuranSearchBlocks.compile([rootBlock({ query: '' })]).error).toContain('كلمة واحدة');
        expect(QuranSearchBlocks.compile([rootBlock({ query: '.*' })]).error).toBeDefined();
        expect(QuranSearchBlocks.types.map((type) => type.value)).toContain('root');
        expect(QuranSearchBlocks.preview(rootBlock())).toBe('كلمات الجذر «ع ل م»: كل كلماته');
    });

    it('searches with a root part, saves it in the link and restores it', function () {
        const location = createLocation();
        const vm = initState(location);
        vm.queryBlocks = QuranSearchBlocks.normalise([rootBlock({ lemmas: ['عِلْم'] })]);
        vm.searchButtonClicked();
        expect(vm.builderError).toBe('');
        expect(vm.foundAyat.length).toBeGreaterThan(0);
        const found = vm.foundAyat.length;
        vm.destroy();

        const restored = initState(createLocation(location.read()));
        expect(restored.savedQueryOnly).toBe(false);
        expect(restored.queryBlocks[0]).toEqual(
            jasmine.objectContaining({ type: 'root', root: 'علم', lemmas: ['عِلْم'], query }),
        );
        expect(restored.foundAyat.length).toBe(found);
        restored.destroy();
    });
});

describe('«كل كلمات الجذر» on a word part', function () {
    it('widens a single word to a root part and narrows it back', function () {
        const vm = initState(createLocation());
        const block = vm.queryBlocks[0];
        block.value = 'يغفر';
        expect(vm.canUseRootWords(block)).toBe(true);
        vm.setRootWords(block, true);
        expect(block.type).toBe('root');
        expect(block.value).toBe('يغفر');
        expect(block.root).toBe('');
        vm.setRootWords(block, false);
        expect(block.type).toBe('text');
        expect(block.matchMode).toBe('whole');
        expect(block.value).toBe('يغفر');
        block.value = 'والله غفور';
        expect(vm.canUseRootWords(block)).toBe(false);
        vm.destroy();
    });
});

describe('«متجاورتان أو بينهما كلمة أو أكثر» between two phrases', function () {
    const between = (value, endValue, extra = {}) =>
        Object.assign(QuranSearchBlocks.create('between', value), { endValue }, extra);
    const regex = (blocks) =>
        getRegexPatternForString(QuranSearchBlocks.compile(blocks).query, { wordMatch: 'contains' });
    const ayat = (blocks) => {
        const pattern = regex(blocks);
        return new Set(
            all_ayat
                .filter((ayah) => {
                    pattern.lastIndex = 0;
                    return pattern.test(ayah.text);
                })
                .map((ayah) => ayah.sura_id + ':' + ayah.verse_id),
        );
    };

    it('is the first option and the default of a new part', function () {
        const vm = initState(createLocation());
        expect(vm.gapOptions[0]).toEqual({ value: 'any', label: 'متجاورتان أو بينهما كلمة أو أكثر' });
        expect(vm.gapOptions.length).toBe(5);
        vm.addBlock('between');
        expect(vm.queryBlocks[0].gapMode).toBe('any');
        expect(vm.distanceDescription(vm.queryBlocks[0])).toBe(vm.gapOptions[0].label);
        expect(vm.blockPreview(between('قال', 'رب'))).toBe(
            '«قال» و«رب»؛ متجاورتان أو بينهما كلمة أو أكثر، بهذا الترتيب',
        );
        vm.destroy();
    });

    it('finds exactly the ayat of the adjacent and the one-or-more options together', function () {
        for (const [first, second] of [['قال', 'رب'], ['إنما', 'هو'], ['الله', 'الله'], ['السماوات', 'والأرض']]) {
            for (const order of ['ordered', 'either']) {
                const mode = (gapMode) => ayat([between(first, second, { gapMode, order })]);
                const adjacent = mode('adjacent'),
                    apart = mode('atLeastOne');
                expect(adjacent.size).toBeGreaterThan(0);
                expect(mode('any')).toEqual(new Set([...adjacent, ...apart]));
            }
        }
    });

    it('stops at the nearest second phrase and passes pause marks', function () {
        const match = (text) => text.match(regex([between('قال', 'رب')]));
        expect(match(' قال ۖ رب ')).not.toBeNull();
        expect(match(' قال موسى رب يا رب ')[0].trim()).toBe('قال موسى رب');
        expect(match(' رب قال ')).toBeNull();
    });

    it('works next to other parts and names the part with a missing phrase', function () {
        const blocks = [QuranSearchBlocks.create('text', 'إذ'), between('قال', 'رب')];
        const found = ayat(blocks);
        expect(found.size).toBeGreaterThan(0);
        expect(QuranSearchBlocks.compile([blocks[0], between('قال', '')]).error).toContain('الجزء 2');
        expect(QuranSearchBlocks.compile([between('', 'رب')]).error).toBeTruthy();
    });

    it('keeps the option in links, and older links keep their own', function () {
        const roundTrip = (block) => {
            const s = QuranSearchBlocks.compile([block]).query;
            const link = QuranSearchLink.encode({ s, qb: JSON.stringify([block]) });
            const vm = initState(createLocation({ q: link }));
            const state = [vm.savedQueryOnly, vm.queryBlocks[0].gapMode, vm.foundAyat.length > 0];
            vm.destroy();
            return state;
        };
        for (const gapMode of ['any', 'atLeastOne', 'adjacent'])
            expect(roundTrip(between('قال', 'رب', { gapMode }))).toEqual([false, gapMode, true]);
        // A link made before this option: 'atLeastOne' was the default and left out.
        const old = [{ type: 'between', value: 'قال', endValue: 'رب' }];
        expect(QuranSearchBlocks.normalise(old)[0].gapMode).toBe('atLeastOne');
    });
});

describe('«كل كلمات الجذر» on words inside other parts', function () {
    const forms = '(?:(?<= )غَفُورٌ(?= )|(?<= )يَغْفِرُ(?= ))';
    const entry = (field, word, text) => ({ field, word, text, root: 'غفر', query: forms });

    it('widens one word of a phrase and keeps the rest', function () {
        const block = Object.assign(QuranSearchBlocks.create('text', 'والله يغفر'), { rootWords: [entry('value', 1, 'يغفر')] });
        const result = QuranSearchBlocks.compile([block]);
        expect(result.query).toBe('والله ' + forms);
        expect(QuranSearchBlocks.preview(block)).toContain('«يغفر» (غ ف ر)');
    });

    it('ignores an entry once its word is no longer typed there, and on a one-word part', function () {
        const block = Object.assign(QuranSearchBlocks.create('text', 'والله يرحم'), { rootWords: [entry('value', 1, 'يغفر')] });
        expect(QuranSearchBlocks.compile([block]).query).toBe('والله يرحم');
        block.value = 'يغفر';
        block.rootWords = [entry('value', 0, 'يغفر')];
        expect(QuranSearchBlocks.compile([block]).query).toBe('يغفر');
    });

    it('widens words of choices, exclusions, both phrases of a distance part, and a context phrase', function () {
        const choices = Object.assign(QuranSearchBlocks.create('alternatives'), {
            choices: [{ value: 'رحيم' }, { value: 'يغفر' }],
            rootWords: [entry('choice:1', 0, 'يغفر')],
        });
        expect(QuranSearchBlocks.compile([choices]).query).toContain(forms);
        const exclude = Object.assign(QuranSearchBlocks.create('exclude'), {
            choices: [{ value: 'يغفر' }],
            rootWords: [entry('choice:0', 0, 'يغفر')],
        });
        const withExclusion = QuranSearchBlocks.compile([QuranSearchBlocks.create('text', 'الله'), exclude]);
        expect(withExclusion.exclusions[0].query).toContain(forms);
        const between = Object.assign(QuranSearchBlocks.create('between', 'يغفر'), {
            endValue: 'يغفر',
            gapMode: 'adjacent',
            rootWords: [entry('value', 0, 'يغفر'), entry('endValue', 0, 'يغفر')],
        });
        expect(QuranSearchBlocks.compile([between]).query).toBe(forms + ' ' + forms);
        const anyGap = Object.assign(QuranSearchBlocks.create('between', 'الله'), {
            endValue: 'يغفر',
            rootWords: [entry('endValue', 0, 'يغفر')],
        });
        expect(QuranSearchBlocks.compile([anyGap]).query).toBe('الله (?:. ){0,200}?' + forms);
        const context = Object.assign(QuranSearchBlocks.create('context', 'يغفر'), { rootWords: [entry('value', 0, 'يغفر')] });
        expect(QuranSearchBlocks.compile([context]).query).toContain(forms);
    });

    it('keeps widened words in saved blocks and drops broken ones', function () {
        const [kept] = QuranSearchBlocks.normalise([{ type: 'text', value: 'والله يغفر', rootWords: [entry('value', 1, 'يغفر'), { field: 'value' }] }]);
        expect(kept.rootWords).toEqual([entry('value', 1, 'يغفر')]);
        const [none] = QuranSearchBlocks.normalise([{ type: 'text', value: 'x', rootWords: 'bad' }]);
        expect('rootWords' in none).toBe(false);
    });

    it('moves widened words with their choice when an earlier choice is removed', function () {
        const vm = initState(createLocation());
        const block = vm.queryBlocks[0];
        block.type = 'alternatives';
        vm.changeBlockType(block);
        block.choices = [{ value: 'رحيم' }, { value: 'عليم' }, { value: 'يغفر' }];
        block.rootWords = [entry('choice:2', 0, 'يغفر')];
        vm.removeChoice(block, 0);
        expect(block.rootWords).toEqual([entry('choice:1', 0, 'يغفر')]);
        vm.destroy();
    });
});

describe('Links with widened words', function () {
    it('keep the widened words in the shared link', function () {
        const forms = '(?:(?<= )غَفُورٌ(?= )|(?<= )يَغْفِرُ(?= ))';
        const blocks = [Object.assign(QuranSearchBlocks.create('text', 'الله غفور'), { rootWords: [{ field: 'value', word: 1, text: 'غفور', root: 'غفر', query: forms }] })];
        const compact = QuranSearchLink.compact({ s: QuranSearchBlocks.compile(blocks).query, qb: JSON.stringify(blocks) });
        expect(JSON.parse(compact.qb)[0].rootWords[0].root).toBe('غفر');
    });
});

describe('Searching while a root part is loading', function () {
    const block = () => ({ ...QuranSearchBlocks.create('root', 'غفر'), id: 1 });
    const finish = (part) =>
        Object.assign(part, { root: 'غفر', lemmas: [], query: '(?<= )غَفُورٌ(?= )' });

    it('runs one press once every pending part has settled', async function () {
        const vm = initState();
        const part = block();
        vm.queryBlocks = [part];
        let loaded, failed;
        vm.trackPart(new Promise((resolve) => (loaded = resolve)));
        vm.trackPart(new Promise((_, reject) => (failed = reject)));
        vm.searchButtonClicked();
        expect(vm.searchWaiting).toBeTrue();
        expect(vm.builderError).toBe('');
        expect(vm.isSearchDone).toBeFalse();
        failed(new Error('offline'));
        await new Promise((resolve) => setTimeout(resolve));
        expect(vm.searchWaiting).toBeTrue();
        finish(part);
        loaded();
        await new Promise((resolve) => setTimeout(resolve));
        expect(vm.searchWaiting).toBeFalse();
        expect(vm.isSearchDone).toBeTrue();
        expect(vm.queryEdited).toBeFalse();
        expect(vm.foundAyat.length).toBeGreaterThan(0);
        vm.destroy();
    });

    it('does not search without a press, or after the user starts a new search', async function () {
        const vm = initState();
        const part = finish(block());
        vm.queryBlocks = [part];
        vm.trackPart(Promise.resolve());
        await new Promise((resolve) => setTimeout(resolve));
        expect(vm.isSearchDone).toBeFalse();
        vm.trackPart(Promise.resolve());
        vm.searchButtonClicked();
        vm.startNewQuery();
        await new Promise((resolve) => setTimeout(resolve));
        expect(vm.searchWaiting).toBeFalse();
        expect(vm.isSearchDone).toBeFalse();
        vm.destroy();
    });
});

describe('«آية تجمع جذور كلمتين أو أكثر»', function () {
    let index;
    beforeAll(async function () {
        index = await QuranRoots.loadIndex(async (url) => JSON.parse(await readFile(new URL('../' + url, import.meta.url), 'utf8')));
    });
    const forms = (root) => index.details(index.rootId(root)).lemmas.flatMap((group) => group.forms);
    const entry = (root) => ({ value: root, root, lemmas: [], query: QuranRoots.formsQuery(forms(root)) });
    const allRoots = (...roots) => Object.assign(QuranSearchBlocks.create('allRoots'), { roots: roots.map(entry) });
    /** Ayat that have an occurrence of every root in the corpus index, without the search engine. */
    const expected = (...roots) => {
        const sets = roots.map((root) => new Set(forms(root).flatMap((form) => form.occurrences.map((place) => place.ayah))));
        return [...sets[0]].filter((ayah) => sets.every((set) => set.has(ayah))).sort((a, b) => a - b)
            .map((ayah) => all_ayat[ayah].sura_id + ':' + all_ayat[ayah].verse_id);
    };
    const run = (blocks, location = createLocation()) => {
        const vm = initState(location);
        vm.queryBlocks = QuranSearchBlocks.normalise(blocks);
        vm.searchButtonClicked();
        expect(vm.builderError).toBe('');
        vm.destroy();
        return vm;
    };
    const found = (vm) => vm.foundAyat.map((ayah) => ayah.sura_id + ':' + ayah.verse_id);

    it('finds exactly the ayat that have a word of every root', function () {
        for (const roots of [['غفر', 'رحم'], ['رحم', 'غفر'], ['علم', 'حكم'], ['أمن', 'عمل', 'صلح'], ['سمو', 'أرض', 'خلق', 'يوم']]) {
            const ayat = expected(...roots);
            expect(ayat.length).toBeGreaterThan(0);
            expect(found(run([allRoots(...roots)]))).withContext(roots.join(' ')).toEqual(ayat);
        }
    });

    it('shows and counts the words of all the roots', function () {
        const vm = run([allRoots('غفر', 'رحم')]);
        const ayah = vm.foundAyat.find((item) => item.sura_id === 2 && item.verse_id === 173);
        expect(ayah.matched).toEqual(['غَفُورٌ', 'رَحِيمٌ']);
        expect(ayah.ayat[0].text_with_highlight.match(/highlightedText/g).length).toBe(2);
    });

    it('is a condition on the ayah next to other parts, wherever it stands', function () {
        const text = Object.assign(QuranSearchBlocks.create('text', 'الله'), { matchMode: 'whole' });
        const ayat = expected('غفر', 'رحم');
        const plain = found(run([text])).filter((ayah) => ayat.includes(ayah));
        expect(plain.length).toBeGreaterThan(0);
        for (const blocks of [[text, allRoots('غفر', 'رحم')], [allRoots('غفر', 'رحم'), text]]) {
            const vm = run(blocks);
            expect(found(vm)).toEqual(plain);
            expect(vm.foundAyat[0].matched.every((word) => /^ال/.test(word.normalize('NFC')))).toBe(true);
            // The words of the roots are highlighted beside the text.
            expect(vm.foundAyat[0].ayat[0].text_with_highlight.match(/highlightedText/g).length).toBeGreaterThan(2);
        }
        const both = run([allRoots('غفر', 'رحم'), allRoots('أمن', 'عمل')]);
        expect(found(both)).toEqual(expected('غفر', 'رحم', 'أمن', 'عمل'));
    });

    it('works with exclusions and does not count excluded words', function () {
        const exclude = (scope, value) => Object.assign(QuranSearchBlocks.create('exclude'), { scope, choices: [{ value }] });
        const verse = found(run([allRoots('غفر', 'رحم'), exclude('verse', 'الله')]));
        const all = expected('غفر', 'رحم');
        expect(verse.length).toBeGreaterThan(0);
        expect(verse.length).toBeLessThan(all.length);
        const word = found(run([exclude('word', 'رحيم'), allRoots('غفر', 'رحم')]));
        expect(word.length).toBeLessThan(all.length);
        expect(word).not.toContain('2:173');
    });

    it('needs all the roots in one ayah when the search crosses ayat', function () {
        const whole = (value) => Object.assign(QuranSearchBlocks.create('text', value), { matchMode: 'whole' });
        const across = [whole('العالمين'), QuranSearchBlocks.create('ayahBreak'), whole('الرحمن')];
        expect(found(run(across))).toEqual(['1:2']);
        // «رب العالمين» and «الرحمن الرحيم» stand in two different ayat.
        expect(found(run([...across, allRoots('ربب', 'رحم')]))).toEqual([]);
        expect(found(run([...across, allRoots('ربب', 'علم')]))).toEqual(['1:2']);
    });

    it('names what is missing', function () {
        const error = (block, ...before) => QuranSearchBlocks.compile([...before, block]).error;
        const block = allRoots('غفر', 'رحم');
        expect(error(QuranSearchBlocks.create('allRoots'))).toContain('الكلمة 1 من الجزء 1');
        expect(error({ ...block, roots: [entry('غفر'), { ...entry('رحم'), query: '' }] })).toContain('الكلمة 2');
        expect(error({ ...block, roots: [entry('غفر'), { value: 'انترنت', root: '', query: '' }] })).toContain('لم يُعثر على جذر «انترنت»');
        expect(error({ ...block, roots: [entry('غفر'), { ...entry('غفر'), value: 'غفور' }] })).toContain('من الجذر نفسه');
        expect(error({ ...block, roots: [entry('غفر'), { ...entry('رحم'), query: '.*' }] })).toBeDefined();
        expect(error({ ...block, roots: [entry('غفر')] })).toContain('من 2 إلى 10');
        expect(error(QuranSearchBlocks.create('text', ''), block)).toContain('الجزء 2');
    });

    it('is saved in links and the library, and restored', function () {
        const location = createLocation();
        const count = run([allRoots('علم', 'أتي', 'أخذ')], location).foundAyat.length;
        expect(count).toBeGreaterThan(0);
        const restored = initState(createLocation(location.read()));
        expect(restored.savedQueryOnly).toBe(false);
        expect(restored.queryBlocks[0].roots).toEqual([entry('علم'), entry('أتي'), entry('أخذ')]);
        expect(restored.foundAyat.length).toBe(count);
        restored.libraryForm.name = 'ثلاثة جذور';
        restored.saveToLibrary();
        expect(restored.libraryStatus).toBe('تم حفظ البحث في هذا المتصفح.');
        restored.destroy();
    });

    it('takes the words typed before it and keeps between 2 and 10 roots', function () {
        const vm = initState();
        vm.queryBlocks[0].value = 'مغفرة ورحمة وعلم';
        vm.addBlock('allRoots');
        expect(vm.queryBlocks.length).toBe(1);
        const [block] = vm.queryBlocks;
        expect(block.roots.map((root) => root.value)).toEqual(['مغفرة', 'ورحمة', 'وعلم']);
        vm.removeRoot(block, 0);
        vm.removeRoot(block, 0);
        expect(block.roots.map((root) => root.value)).toEqual(['ورحمة', 'وعلم']);
        for (let i = 0; i < 12; i++) vm.addRoot(block);
        expect(block.roots.length).toBe(10);
        expect(QuranSearchBlocks.create('allRoots', 'ر ح م').roots.map((root) => root.value)).toEqual(['ر ح م', '']);
        vm.destroy();
    });
});

describe('Words after a sign that ends its ayah', function () {
    let vm;
    const part = (type, value, options) => Object.assign(QuranSearchBlocks.create(type, value), options);
    const sign = (symbol, options) => part('symbol', '', { symbol, ...options });
    const places = () => vm.foundAyat.map((group) => group.ayat.map((ayah) => ayah.sura_id + ':' + ayah.verse_id).join('+'));
    function run(blocks) {
        vm.queryBlocks = blocks;
        vm.searchButtonClicked();
        expect(vm.builderError).toBe('');
    }
    beforeEach(function () {
        vm = initState();
    });
    afterEach(function () {
        vm.destroy();
    });

    // 7:206, 53:62 and 96:19 end their surah.
    const afterSajda = ['13:15+13:16', '16:50+16:51', '17:109+17:110', '19:58+19:59', '22:18+22:19', '22:77+22:78',
        '25:60+25:61', '27:26+27:27', '32:15+32:16', '38:24+38:25', '41:38+41:39', '84:21+84:22'];

    it('finds any word after the sajda sign in the next ayah of the surah', function () {
        run([sign('۩'), part('word')]);
        expect(places()).toEqual(afterSajda);
        expect(vm.resultsCrossAyah).toBeTrue();
        expect(vm.foundAyat.every((group) => group.ayat.every((ayah) => ayah.text_with_highlight.includes('highlightedText')))).toBeTrue();
    });

    it('collects the words after the sajda sign', function () {
        run([sign('۩', { symbolMode: 'after', count: 2 })]);
        expect(places()).toEqual(afterSajda);
        expect(vm.foundAyat[0].matched).toEqual(['قُلْ مَنْ']);
    });

    it('checks a named word, words before the sign, and an exclusion', function () {
        run([sign('۩'), part('text', 'قل', { matchMode: 'whole' })]);
        expect(places()).toEqual(['13:15+13:16', '17:109+17:110']);
        run([part('text', 'والآصال', { matchMode: 'whole' }), sign('۩'), part('exclude', '', { choices: [{ value: 'خشوعا' }] }), part('text', 'قل', { matchMode: 'whole' })]);
        expect(places()).toEqual(['13:15+13:16']);
    });

    it('finds a sakta inside its ayah and at its end, in the order of the Quran', function () {
        run([sign('ۜ'), part('word')]);
        expect(places()).toEqual(['18:1+18:2', '36:52', '69:28+69:29', '75:27', '83:14']);
        run([sign('ۜ', { symbolMode: 'after' })]);
        expect(places()).toEqual(['18:1+18:2', '36:52', '69:28+69:29', '75:27', '83:14']);
    });

    it('keeps the ayah of the sign when nothing follows it, and an ayah break written after it', function () {
        run([sign('۩')]);
        expect(places().length).toBe(15);
        expect(vm.resultsCrossAyah).toBeFalse();
        run([sign('۩'), part('ayahBreak'), part('word')]);
        expect(places()).toEqual(afterSajda);
    });

    it('stays inside the ayah for the signs that never end one', function () {
        for (const { value } of QuranSearchBlocks.symbols.filter((symbol) => !'۩ۜ'.includes(symbol.value))) {
            run([sign(value), part('word')]);
            expect(vm.foundAyat.length).withContext(value).toBeGreaterThan(0);
            expect(vm.foundAyat.every((group) => group.ayat.length === 1)).withContext(value).toBeTrue();
        }
    });

    it('opens links and saved searches made before, with the results they missed', function () {
        const blocks = [sign('۩'), part('word')];
        const params = { s: '۩ . ', qb: JSON.stringify(blocks) };
        expect(QuranSearchBlocks.compile(blocks).query).toBe(params.s);
        for (const saved of [{ q: QuranSearchLink.encode(params) }, { s: '۩ .' }]) {
            vm.restoreLocation(saved, true);
            expect(places()).toEqual(afterSajda);
        }
        expect(() => QuranLibraryData.entry({ id: 'a', name: 'سجدة', group: 'عام', q: QuranSearchLink.encode(params), createdAt: 1, updatedAt: 1 })).not.toThrow();
        vm.queryBlocks = [part('text', 'الله')];
        vm.searchButtonClicked();
        expect(vm.resultsCrossAyah).toBeFalse();
    });
});
