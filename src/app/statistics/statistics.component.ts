import { DecimalPipe, DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, Injector } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NumberDigitsDirective } from '../core/number-digits.directive';
import { toLatin } from '../core/numerals.mjs';
import { PageLocation } from '../core/page-location';
import { all_ayat, all_suwar, QuranResults, QuranSearchLink } from '../core/quran-engine.mjs';
import { LetterChartDirective, VerseChartDirective, WordChartDirective } from './statistics-charts';
import {
    calculateStatistics, diagramRange, LetterRow, Marks, Metric, Occurrence, VerseRow, wordKey, wordOccurrences, WordRow,
} from './statistics-data';
import { SurahTopicsComponent, TopicExport } from './surah-topics.component';

type Tab = 'words' | 'letters' | 'lengths' | 'topics';
type Sort = 'frequency' | 'alphabetical';
type ExportKind = Exclude<Tab, 'topics'> | 'range' | 'summary';
type Cell = string | number;

interface Surah {
    order: number;
    title: string;
    where: string;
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
    topicFilter?: unknown;
}

@Component({
    selector: 'app-statistics',
    standalone: true,
    imports: [DecimalPipe, FormsModule, NumberDigitsDirective, WordChartDirective, LetterChartDirective, VerseChartDirective, SurahTopicsComponent],
    templateUrl: './statistics.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatisticsComponent {
    private readonly location = inject(PageLocation);
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly cdr = inject(ChangeDetectorRef);
    readonly suwar = all_suwar as Surah[];

    viewState: ViewState = {id: 1, marks: 'ignore', tab: 'words', word: null, ayah: 1, metric: 'words', start: 1, end: 7, letter: null};
    stats = calculateStatistics(all_ayat, 1, 'ignore');
    selectedSurah = this.suwar[0];
    selectedStatsAyah = this.stats.verses[0];
    diagramOptions = {wordLimit: 10, start: 1 as number | null, end: 7 as number | null};
    wordOptions: {filter: string; once: boolean; sort: Sort; limit: number; occurrenceLimit: number} =
        {filter: '', once: false, sort: 'frequency', limit: 20, occurrenceLimit: 10};
    filteredWords: WordRow[] = [];
    wordDiagramRows: WordRow[] = [];
    activeWord: WordRow | null = null;
    wordOccurrences: Occurrence[] = [];
    rangeVerses: VerseRow[] = [];
    rangeSummary = {ayat: 0, words: 0, letters: 0};
    selectedLetterRows: LetterRow[] = [];
    selectedLetterSummary = {label: '', count: 0, percentage: 0};
    statisticsLink = '';
    copyStatisticsStatus = '';
    private pendingWrites = 0;

    constructor() {
        this.readLocation();
        this.location.changes.pipe(takeUntilDestroyed()).subscribe(() => {
            // The page already shows what it writes itself. Reading it back could undo a choice made meanwhile.
            if (!this.pendingWrites) this.readLocation();
        });
    }

    changeSurah(id: number): void {
        this.changeStatistics(id, this.viewState.marks);
    }

    changeMarks(marks: Marks): void {
        this.changeStatistics(this.viewState.id, marks);
    }

    private changeStatistics(id: number, marks: Marks): void {
        this.applyState({...this.viewState, id, marks, word: null, ayah: null, start: null, end: null, letter: null, topicFilter: undefined});
        this.saveState();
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
    }

    updateWordFilters(options: Partial<{filter: string; once: boolean; sort: Sort}>): void {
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

    changeTopicFilter(filter: unknown): void {
        this.viewState.topicFilter = filter;
        this.saveState(true);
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
        this.downloadCsv(kind, this.statisticsCsvRows(kind));
    }

    exportTopics({kind, header, rows}: TopicExport): void {
        const {title, order} = this.selectedSurah;
        this.downloadCsv(kind, [['السورة', 'رقم السورة', ...header], ...rows.map((row) => [title, order, ...row])]);
    }

    private downloadCsv(kind: string, rows: Cell[][]): void {
        const blob = new Blob([QuranResults.csv(rows)], {type: 'text/csv;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const link = this.document.createElement('a');
        link.href = url;
        link.download = `quran-surah-${this.viewState.id}-${kind}.csv`;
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
                    [...header, 'الكلمة', 'عدد التكرارات', 'أرقام الآيات'],
                    ...this.filteredWords.map((word) => [...prefix, word.key, word.count, word.verseIds.join('، ')]),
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
        const tab = (['letters', 'lengths', 'topics'] as const).find((name) => name === state['tab']) ?? 'words';
        const [start, end] = diagramRange(this.stats.verses, state['start'], state['end']);
        this.viewState = {
            id, marks, tab, start, end,
            word: typeof state['word'] === 'string' ? state['word'] : null,
            ayah: Number(toLatin(state['ayah'])) || start,
            metric: state['metric'] === 'letters' ? 'letters' : 'words',
            letter: typeof state['letter'] === 'string' ? state['letter'] : null,
            topicFilter: state['topicFilter'],
        };
        const filter = typeof state['filter'] === 'string' ? state['filter'].slice(0, 100) : '';
        const once = state['once'] === true;
        const sort = state['sort'] === 'alphabetical' ? 'alphabetical' : 'frequency';
        if (changed || filter !== this.wordOptions.filter || once !== this.wordOptions.once || sort !== this.wordOptions.sort)
            this.wordOptions.limit = 20;
        Object.assign(this.wordOptions, {filter, once, sort});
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
        if (this.activeWord?.key !== this.viewState.word) this.wordOptions.occurrenceLimit = 10;
        this.activeWord = this.stats.words.find((word) => word.key === this.viewState.word) ?? null;
        this.wordOccurrences = this.activeWord ? wordOccurrences(this.stats, this.activeWord.key, this.viewState.marks) : [];
        if (!this.activeWord) this.viewState.word = null;
    }

    private updateWordRows(): void {
        const needle = wordKey(this.wordOptions.filter.trim(), this.viewState.marks);
        this.filteredWords = this.stats.words.filter((word) =>
            (!this.wordOptions.once || word.count === 1) && (!needle || word.key.includes(needle)),
        );
        if (this.wordOptions.sort === 'alphabetical') this.filteredWords.sort((a, b) => a.key.localeCompare(b.key));
        this.wordDiagramRows = this.filteredWords.slice(0, this.diagramOptions.wordLimit);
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
            sort: this.wordOptions.sort === 'alphabetical' ? 'alphabetical' : undefined,
        };
    }

    private saveState(replace = false): void {
        this.clearShare();
        this.pendingWrites += 1;
        void this.location.write({state: QuranSearchLink.encode(this.pageState())}, {replace})
            .finally(() => this.pendingWrites -= 1);
    }

    private readLocation(): void {
        const raw = this.location.read();
        const params = typeof raw['state'] === 'string' ? QuranSearchLink.parameters({q: raw['state']}) : raw;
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

    private scrollSelectedVerse(): void {
        if (this.viewState.tab !== 'lengths') return;
        afterNextRender(() => {
            this.document.getElementById('stats-bar-' + this.viewState.ayah)
                ?.scrollIntoView({block: 'nearest', inline: 'center'});
        }, {injector: this.injector});
    }
}
