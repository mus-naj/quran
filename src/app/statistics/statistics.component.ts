import { DecimalPipe, DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, Injector } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NumberDigitsDirective } from '../core/number-digits.directive';
import { toLatin } from '../core/numerals.mjs';
import { PageLocation } from '../core/page-location';
import { pageOf } from '../core/mushaf.mjs';
import { all_ayat, all_suwar, QuranResults, QuranSearchLink } from '../core/quran-engine.mjs';
import { counted } from '../search/results-summary.mjs';
import { isFunctionWord } from './function-words.mjs';
import { OccurrenceListComponent } from './occurrence-list.component';
import { LetterChartDirective, VerseChartDirective, WordChartDirective } from './statistics-charts';
import {
    calculateStatistics, Corpus, countPhrase, diagramRange, distinctiveness, LetterRow, Marks, Metric, Occurrence, Phrase,
    phraseOccurrences, readCorpus, repeatedPhrases, surahSummaries, SurahSummary, VerseRow, wordKey, wordOccurrences, WordRow,
} from './statistics-data';
import { wordSearchLink } from './statistics-links';
import { SurahComparisonComponent } from './surah-comparison.component';
import { SurahRootsComponent } from './surah-roots.component';

const TABS = ['words', 'roots', 'phrases', 'letters', 'lengths', 'surahs'] as const;
type Tab = typeof TABS[number];
const SORTS = ['frequency', 'distinctive', 'alphabetical'] as const;
type Sort = typeof SORTS[number];
type ExportKind = Tab | 'range' | 'summary';
type Cell = string | number;

const TIMES = ['مرة واحدة', 'مرتين', 'مرات', 'مرة', 'مرة'];
const AYAT = ['آية واحدة', 'آيتين', 'آيات', 'آية', 'آية'];
const WORDS = ['كلمة واحدة', 'كلمتان', 'كلمات', 'كلمة', 'كلمة'];
const SURAHS = ['سورة واحدة', 'سورتين', 'سور', 'سورة', 'سورة'];

interface WordOptions {
    filter: string;
    once: boolean;
    /** Only the words that no other surah has. */
    exclusive: boolean;
    /** Leave out particles and pronouns. */
    hideCommon: boolean;
    sort: Sort;
    limit: number;
}

interface Surah {
    order: number;
    title: string;
    where: string;
    'arrival order': number;
}

interface ViewState {
    id: number;
    marks: Marks;
    tab: Tab;
    word: string | null;
    ayah: number;
    metric: Metric;
    start: number;
    end: number;
    letter: string | null;
    phrase: string | null;
    root: string | null;
}

/** Read once for each way of grouping, and kept while the site is open. */
const corpora = new Map<Marks, Corpus>();

@Component({
    selector: 'app-statistics',
    standalone: true,
    imports: [DecimalPipe, FormsModule, NumberDigitsDirective, WordChartDirective, LetterChartDirective, VerseChartDirective,
        OccurrenceListComponent, SurahComparisonComponent, SurahRootsComponent],
    templateUrl: './statistics.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatisticsComponent {
    private readonly location = inject(PageLocation);
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly cdr = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    readonly suwar = all_suwar as Surah[];

    viewState: ViewState = {id: 1, marks: 'ignore', tab: 'words', word: null, ayah: 1, metric: 'words', start: 1, end: 7,
        letter: null, phrase: null, root: null};
    stats = calculateStatistics(all_ayat, 1, 'ignore');
    selectedSurah = this.suwar[0];
    selectedStatsAyah = this.stats.verses[0];
    diagramOptions = {wordLimit: 10, start: 1 as number | null, end: 7 as number | null};
    wordOptions: WordOptions = {filter: '', once: false, exclusive: false, hideCommon: true, sort: 'frequency', limit: 20};
    filteredWords: WordRow[] = [];
    wordDiagramRows: WordRow[] = [];
    activeWord: WordRow | null = null;
    wordOccurrences: Occurrence[] = [];
    hiddenWords = 0;
    mostFrequent = 1;
    /** All the ayat, for comparing the surah with them. It is read after the page shows, because it takes a moment. */
    corpus: Corpus | null = null;
    summaries: SurahSummary[] = [];
    selectedSummary: SurahSummary | null = null;
    lengthRank = 0;
    distinctiveWords: WordRow[] = [];
    wordInQuran: {count: number; surahs: number; others: Array<{id: number; title: string; count: number; href: string}>; search: string} | null = null;
    phrases: Phrase[] = [];
    phraseLimit = 20;
    activePhrase: Phrase | null = null;
    activePhraseOccurrences: Occurrence[] = [];
    phraseInQuran = {count: 0, search: ''};
    readonly times = (count: number): string => counted(count, TIMES);
    readonly ayat = (count: number): string => counted(count, AYAT);
    readonly words = (count: number): string => counted(count, WORDS);
    readonly surahs = (count: number): string => counted(count, SURAHS);
    rangeVerses: VerseRow[] = [];
    rangeSummary = {ayat: 0, words: 0, letters: 0};
    selectedLetterRows: LetterRow[] = [];
    selectedLetterSummary = {label: '', count: 0, percentage: 0};
    statisticsLink = '';
    copyStatisticsStatus = '';

    constructor() {
        this.readLocation();
        this.location.changes.pipe(takeUntilDestroyed()).subscribe(() => this.readLocation());
    }

    changeSurah(id: number): void {
        this.changeStatistics(id, this.viewState.marks);
    }

    changeMarks(marks: Marks): void {
        this.changeStatistics(this.viewState.id, marks);
    }

    private changeStatistics(id: number, marks: Marks): void {
        this.applyState({...this.surahState(id), marks});
        this.saveState();
    }

    /** The same view of another surah, without what was chosen in this one. */
    private surahState(id: number): Record<string, unknown> {
        return {
            ...this.pageState(), id, filter: undefined, word: null, ayah: null, start: null, end: null, letter: null,
            phrase: null, root: null,
        };
    }

    openSurah(id: number): void {
        this.applyState({...this.surahState(id), tab: 'words'});
        this.saveState();
        this.scrollTo('stats-surah-title');
    }

    get pages(): string {
        const [first, last] = [pageOf(this.viewState.id, 1), pageOf(this.viewState.id, this.stats.ayahCount)];
        return first === last ? 'الصفحة ' + first : `الصفحات ${first}–${last}`;
    }

    switchStatsTab(tab: Tab): void {
        this.viewState.tab = tab;
        this.saveState();
        this.scrollSelectedVerse();
    }

    chooseStatsWord(word: WordRow | null): void {
        this.viewState.word = word?.key ?? null;
        this.selectWord();
        this.saveState();
        if (word) this.scrollTo('stats-occurrences-title');
    }

    /** From the highlights, which are above the tabs. */
    openWord(word: WordRow): void {
        this.viewState.tab = 'words';
        this.chooseStatsWord(word);
    }

    openExclusiveWords(): void {
        this.viewState.tab = 'words';
        this.viewState.word = null;
        this.selectWord();
        Object.assign(this.wordOptions, {filter: '', once: false, exclusive: true, limit: 20});
        this.updateWordRows();
        this.saveState();
        this.scrollTo('stats-words-title');
    }

    choosePhrase(phrase: Phrase | null): void {
        this.viewState.tab = 'phrases';
        this.viewState.phrase = phrase?.key ?? null;
        this.selectPhrase();
        this.saveState();
        if (phrase) this.scrollTo('stats-phrase-title');
    }

    chooseRoot(root: string | null): void {
        this.viewState.root = root;
        this.saveState();
    }

    updateWordFilters(options: Partial<WordOptions>): void {
        Object.assign(this.wordOptions, options);
        this.wordOptions.limit = 20;
        this.updateWordRows();
        this.saveState(true);
    }

    changeWordDiagramLimit(limit: number): void {
        this.diagramOptions.wordLimit = limit;
        this.updateWordRows();
        this.saveState(true);
    }

    chooseStatsLetter(letter: string | null): void {
        this.viewState.letter = letter;
        this.updateLetterSelection();
        this.saveState();
    }

    chooseStatsAyahNumber(verseId: number): void {
        const verse = this.stats.verses.find((candidate) => candidate.verse_id === verseId);
        if (verse) this.chooseStatsAyah(verse);
    }

    chooseStatsAyah(verse: VerseRow): void {
        this.selectedStatsAyah = verse;
        this.viewState.ayah = verse.verse_id;
        this.viewState.tab = 'lengths';
        if (verse.verse_id < this.viewState.start || verse.verse_id > this.viewState.end) {
            [this.viewState.start, this.viewState.end] = diagramRange(this.stats.verses, null, null);
            this.updateRangeSummary();
        }
        this.saveState();
        this.scrollSelectedVerse();
    }

    changeDiagramMetric(metric: Metric): void {
        this.viewState.metric = metric;
        this.saveState();
    }

    applyDiagramRange(): void {
        this.setDiagramRange(this.diagramOptions.start, this.diagramOptions.end);
    }

    setDiagramRange(start: number | null, end: number | null): void {
        [this.viewState.start, this.viewState.end] = diagramRange(this.stats.verses, start, end);
        this.selectVerseInRange(this.viewState.ayah);
        this.updateRangeSummary();
        this.saveState();
    }

    verseLink(verse: Pick<VerseRow, 'sura_id' | 'verse_id'>): string {
        return `#!/surah?id=${verse.sura_id}#ayah-${verse.verse_id}`;
    }

    async copyStatisticsLink(): Promise<void> {
        const link = this.location.baseUrl() + '#!/statistics?state=' + QuranSearchLink.encode(this.pageState());
        this.statisticsLink = link;
        this.copyStatisticsStatus = '';
        this.cdr.markForCheck();

        try {
            const clipboard = this.document.defaultView?.navigator.clipboard;
            if (clipboard?.writeText) {
                await clipboard.writeText(link);
                if (this.statisticsLink === link) {
                    this.copyStatisticsStatus = 'تم نسخ الرابط';
                    this.cdr.markForCheck();
                }
                return;
            }
        } catch {
            // Some browsers reject clipboard access. Leave the field ready for manual copying.
        }
        this.focusShareField(link);
    }

    exportStatistics(kind: ExportKind): void {
        this.exportRows(kind, this.statisticsCsvRows(kind));
    }

    /** rows: a table whose first row is its header; the surah is added to each row. */
    exportSurahRows(kind: ExportKind, [header, ...rows]: Cell[][]): void {
        this.exportRows(kind, [['السورة', 'رقم السورة', ...header], ...rows.map((row) => [this.selectedSurah.title, this.viewState.id, ...row])]);
    }

    exportRows(kind: ExportKind, rows: Cell[][]): void {
        const blob = new Blob([QuranResults.csv(rows)], {type: 'text/csv;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const link = this.document.createElement('a');
        link.href = url;
        link.download = kind === 'surahs' ? 'quran-surahs.csv' : `quran-surah-${this.viewState.id}-${kind}.csv`;
        this.document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    statisticsCsvRows(kind: ExportKind): Cell[][] {
        const prefix = [this.selectedSurah.title, this.viewState.id, this.viewState.marks === 'keep' ? 'مع اعتبار التشكيل' : 'دون اعتبار التشكيل'];
        const header = ['السورة', 'رقم السورة', 'تجميع الكلمات'];
        switch (kind) {
            case 'words':
                return [
                    [...header, 'الكلمة', 'عدد التكرارات', 'أرقام الآيات', 'عدد التكرارات في القرآن'],
                    ...this.filteredWords.map((word) => [...prefix, word.key, word.count, word.verseIds.join('، '), this.quranCount(word)]),
                ];
            case 'phrases':
                return [
                    [...header, 'العبارة', 'عدد الكلمات', 'عدد التكرارات', 'أرقام الآيات'],
                    ...this.phrases.map((phrase) => [...prefix, phrase.key, phrase.length, phrase.count, phrase.verseIds.join('، ')]),
                ];
            case 'letters':
                return [
                    [...header, 'الحرف', 'عدد التكرارات', 'النسبة المئوية'],
                    ...this.stats.letters.map((letter) => [...prefix, letter.letter, letter.count, letter.percentage.toFixed(2)]),
                ];
            case 'lengths':
            case 'range': {
                const base = this.location.baseUrl();
                const verses = kind === 'range' ? this.rangeVerses : this.stats.verses;
                return [
                    [...header, 'رقم الآية', 'عدد الكلمات', 'عدد الحروف', 'نص الآية', 'الرابط'],
                    ...verses.map((verse) => [
                        ...prefix, verse.verse_id, verse.wordCount, verse.letterCount, verse.text.trim(), base + this.verseLink(verse),
                    ]),
                ];
            }
            default: {
                const stats = this.stats;
                const summary = [
                    ['عدد الآيات', stats.ayahCount],
                    ['عدد الكلمات', stats.totalWords],
                    ['عدد الحروف', stats.totalLetters],
                    ['الكلمات المختلفة', stats.distinctWords],
                    ['الكلمات الواردة مرة واحدة', stats.singletons],
                    ['متوسط كلمات الآية', stats.averageWords.toFixed(2)],
                    ['أطول آية بالكلمات', stats.maxWords],
                    ['آيات بطول أقصى', stats.longest.map((verse) => verse.verse_id).join('، ')],
                    ['أقصر آية بالكلمات', stats.minWords],
                    ['آيات بطول أدنى', stats.shortest.map((verse) => verse.verse_id).join('، ')],
                ];
                return [[...header, 'الإحصاء', 'القيمة'], ...summary.map((row) => [...prefix, ...row])];
            }
        }
    }

    private applyState(state: Record<string, unknown>): void {
        let id = Number(toLatin(state['id']));
        if (!Number.isInteger(id) || id < 1 || id > this.suwar.length) id = 1;
        const marks: Marks = state['marks'] === 'keep' ? 'keep' : 'ignore';
        const changed = this.viewState.id !== id || this.viewState.marks !== marks;
        if (changed) this.stats = calculateStatistics(all_ayat, id, marks);
        const tab = TABS.find((name) => name === state['tab']) ?? 'words';
        const [start, end] = diagramRange(this.stats.verses, state['start'], state['end']);
        this.viewState = {
            id, marks, tab, start, end,
            word: typeof state['word'] === 'string' ? state['word'] : null,
            ayah: Number(toLatin(state['ayah'])) || start,
            metric: state['metric'] === 'letters' ? 'letters' : 'words',
            letter: typeof state['letter'] === 'string' ? state['letter'] : null,
            phrase: typeof state['phrase'] === 'string' ? state['phrase'] : null,
            root: typeof state['root'] === 'string' ? state['root'] : null,
        };
        const filter = typeof state['filter'] === 'string' ? state['filter'].slice(0, 100) : '';
        const once = state['once'] === true;
        const exclusive = state['exclusive'] === true;
        const hideCommon = state['common'] === 'hide';
        const sort = SORTS.find((name) => name === state['sort']) ?? 'frequency';
        const options = {filter, once, exclusive, hideCommon, sort};
        if (changed || Object.entries(options).some(([name, value]) => this.wordOptions[name as keyof WordOptions] !== value))
            this.wordOptions.limit = 20;
        Object.assign(this.wordOptions, options);
        if (changed || !this.corpus) this.compareWithQuran();
        this.selectPhrase();
        this.selectedSurah = this.suwar[id - 1];
        this.diagramOptions.wordLimit = state['bars'] === 20 ? 20 : 10;
        this.selectVerseInRange(this.viewState.ayah);
        this.updateRangeSummary();
        this.updateLetterSelection();
        this.selectWord();
        this.updateWordRows();
    }

    private selectVerseInRange(verseId: number): void {
        const {start, end} = this.viewState;
        const verse = this.stats.verses.find((candidate) => candidate.verse_id === verseId && verseId >= start && verseId <= end)
            ?? this.stats.verses.find((candidate) => candidate.verse_id === start)
            ?? this.stats.verses[0];
        this.selectedStatsAyah = verse;
        this.viewState.ayah = verse.verse_id;
    }

    private selectWord(): void {
        this.activeWord = this.stats.words.find((word) => word.key === this.viewState.word) ?? null;
        this.wordOccurrences = this.activeWord ? wordOccurrences(this.stats, this.activeWord.key, this.viewState.marks) : [];
        if (!this.activeWord) this.viewState.word = null;
        this.describeWordInQuran();
    }

    private updateWordRows(): void {
        const {filter, once, exclusive, hideCommon, sort} = this.wordOptions;
        const needle = wordKey(filter.trim(), this.viewState.marks);
        const words = this.stats.words.filter((word) =>
            (!once || word.count === 1) && (!needle || word.key.includes(needle)) &&
            (!exclusive || !this.corpus || this.quranCount(word) === word.count),
        );
        this.filteredWords = hideCommon ? words.filter((word) => !this.isCommon(word)) : words;
        this.hiddenWords = words.length - this.filteredWords.length;
        this.mostFrequent = Math.max(1, ...this.filteredWords.map((word) => word.count));
        if (sort === 'alphabetical') this.filteredWords.sort((a, b) => a.key.localeCompare(b.key));
        if (sort === 'distinctive' && this.corpus) this.filteredWords = this.byDistinctiveness(this.filteredWords);
        this.wordDiagramRows = this.filteredWords.slice(0, this.diagramOptions.wordLimit);
    }

    quranCount(word: WordRow): number {
        return this.corpus?.words.get(word.key)?.count ?? word.count;
    }

    private isCommon(word: WordRow): boolean {
        return isFunctionWord(wordKey(word.key, 'ignore'));
    }

    private byDistinctiveness(words: WordRow[]): WordRow[] {
        const score = (word: WordRow) =>
            distinctiveness(word.count, this.quranCount(word), this.stats.totalWords, this.corpus!.totalWords);
        return words.map((word) => ({word, score: score(word)})).sort((a, b) => b.score - a.score).map(({word}) => word);
    }

    /** Everything that needs the rest of the Quran. */
    private compareWithQuran(): void {
        const {id, marks} = this.viewState;
        this.corpus = corpora.get(marks) ?? null;
        if (!this.corpus) {
            this.phrases = [];
            setTimeout(() => {
                if (!corpora.has(marks)) corpora.set(marks, readCorpus(all_ayat, marks));
                if (this.destroyRef.destroyed || this.viewState.marks !== marks || this.corpus) return;
                this.compareWithQuran();
                this.selectWord();
                this.selectPhrase();
                this.updateWordRows();
                this.cdr.markForCheck();
            });
            return;
        }
        this.summaries = surahSummaries(this.corpus);
        const summary = this.summaries.find((row) => row.id === id)!;
        this.selectedSummary = summary;
        this.lengthRank = 1 + this.summaries.filter((row) => row.words > summary.words).length;
        this.distinctiveWords = this.byDistinctiveness(this.stats.words.filter((word) => word.count > 1 && !this.isCommon(word))).slice(0, 6);
        this.phrases = repeatedPhrases(this.corpus, id);
        this.phraseLimit = 20;
    }

    private selectPhrase(): void {
        const phrase = this.phrases.find((candidate) => candidate.key === this.viewState.phrase) ?? null;
        this.activePhrase = phrase;
        if (!this.corpus) return;
        if (!phrase) {
            this.viewState.phrase = null;
            return;
        }
        this.activePhraseOccurrences = phraseOccurrences(this.stats, phrase.key, this.viewState.marks);
        this.phraseInQuran = {count: countPhrase(this.corpus, phrase.key), search: wordSearchLink(phrase.key)};
    }

    private describeWordInQuran(): void {
        const found = this.activeWord && this.corpus?.words.get(this.activeWord.key);
        this.wordInQuran = !found ? null : {
            count: found.count,
            surahs: found.surahs.size,
            others: [...found.surahs].filter(([id]) => id !== this.viewState.id).sort((a, b) => b[1] - a[1]).slice(0, 6)
                .map(([id, count]) => ({
                    id, count, title: this.suwar[id - 1].title,
                    href: '#!/statistics?state=' + QuranSearchLink.encode({...this.surahState(id), tab: 'words', word: this.activeWord!.key}),
                })),
            search: wordSearchLink(this.activeWord!.key),
        };
    }

    private updateRangeSummary(): void {
        const {start, end} = this.viewState;
        this.diagramOptions.start = start;
        this.diagramOptions.end = end;
        this.rangeVerses = this.stats.verses.filter((verse) => verse.verse_id >= start && verse.verse_id <= end);
        this.rangeSummary = {
            ayat: this.rangeVerses.length,
            words: this.rangeVerses.reduce((sum, verse) => sum + verse.wordCount, 0),
            letters: this.rangeVerses.reduce((sum, verse) => sum + verse.letterCount, 0),
        };
    }

    private updateLetterSelection(): void {
        const key = this.viewState.letter;
        this.selectedLetterRows = key === 'other' ? this.stats.letters.slice(8) : this.stats.letters.filter((row) => row.letter === key);
        if (!this.selectedLetterRows.length) this.viewState.letter = null;
        const count = this.selectedLetterRows.reduce((sum, row) => sum + row.count, 0);
        this.selectedLetterSummary = {
            label: key === 'other' ? 'بقية الحروف' : key ?? '',
            count,
            percentage: this.stats.totalLetters ? 100 * count / this.stats.totalLetters : 0,
        };
    }

    private pageState(): Record<string, unknown> {
        return {
            ...this.viewState,
            bars: this.diagramOptions.wordLimit === 20 ? 20 : undefined,
            filter: this.wordOptions.filter || undefined,
            once: this.wordOptions.once || undefined,
            sort: this.wordOptions.sort === 'frequency' ? undefined : this.wordOptions.sort,
            exclusive: this.wordOptions.exclusive || undefined,
            common: this.wordOptions.hideCommon ? 'hide' : undefined,
        };
    }

    private saveState(replace = false): void {
        this.clearShare();
        void this.location.write({state: QuranSearchLink.encode(this.pageState())}, {replace});
    }

    private readLocation(): void {
        const raw = this.location.read();
        // Links from before particles could be hidden show them, as they did.
        const params = typeof raw['state'] === 'string' ? QuranSearchLink.parameters({q: raw['state']}) : {...raw, common: 'hide'};
        const previous = this.viewState;
        this.applyState(params);
        this.clearShare();
        this.cdr.markForCheck();
        if (previous.tab !== this.viewState.tab || (previous.ayah !== this.viewState.ayah &&
            previous.start === this.viewState.start && previous.end === this.viewState.end)) this.scrollSelectedVerse();
    }

    private clearShare(): void {
        this.statisticsLink = '';
        this.copyStatisticsStatus = '';
    }

    private focusShareField(link: string): void {
        const focus = () => {
            if (this.statisticsLink !== link) return;
            const field = this.document.getElementById('statistics-share-link') as HTMLInputElement | null;
            field?.focus();
            field?.select();
            let copied = false;
            try {
                copied = !!field && this.document.execCommand('copy');
            } catch {
                // A selected field is sufficient for manual copying.
            }
            this.copyStatisticsStatus = copied ? 'تم نسخ الرابط' : 'حدد الرابط وانسخه لمشاركة هذه الإحصاءات.';
            this.cdr.markForCheck();
        };
        if (this.document.getElementById('statistics-share-link')) focus();
        else afterNextRender(focus, {injector: this.injector});
    }

    scrollTo(id: string): void {
        afterNextRender(() => this.document.getElementById(id)?.scrollIntoView({block: 'start'}), {injector: this.injector});
    }

    private scrollSelectedVerse(): void {
        if (this.viewState.tab !== 'lengths') return;
        afterNextRender(() => {
            this.document.getElementById('stats-bar-' + this.viewState.ayah)
                ?.scrollIntoView({block: 'nearest', inline: 'center'});
        }, {injector: this.injector});
    }
}
