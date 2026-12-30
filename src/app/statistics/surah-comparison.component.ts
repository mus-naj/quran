import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { all_suwar } from '../core/quran-engine.mjs';
import { SurahSummary } from './statistics-data';

const PLACES = ['مَكيَّة', 'مَدنيَّة'];
const COLUMNS = {
    ayat: 'الآيات',
    words: 'الكلمات',
    letters: 'الحروف',
    average: 'متوسط كلمات الآية',
    exclusive: 'كلمات لا ترد في غيرها',
} as const;
type Column = keyof typeof COLUMNS;
type Sort = Column | 'order' | 'revelation';

interface Row extends SurahSummary {
    title: string;
    where: string;
    revelation: number;
}

/** The 114 surahs side by side. */
@Component({
    selector: 'quran-surah-comparison',
    imports: [DecimalPipe, FormsModule],
    templateUrl: './surah-comparison.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SurahComparisonComponent {
    readonly summaries = input.required<SurahSummary[]>();
    readonly surah = input.required<number>();
    readonly surahSelect = output<number>();
    readonly exported = output<Array<Array<string | number>>>();

    protected readonly columns = Object.entries(COLUMNS).map(([key, label]) => ({key: key as Column, label}));
    protected readonly places = PLACES;
    protected readonly sort = signal<Sort>('words');
    protected readonly place = signal('');
    /** The column with the bars; it is also the only one on a narrow screen. */
    protected readonly measure = computed<Column>(() => {
        const sort = this.sort();
        return sort === 'order' || sort === 'revelation' ? 'words' : sort;
    });

    private readonly all = computed(() => this.summaries().map((summary): Row => {
        const surah = all_suwar[summary.id - 1];
        return {...summary, title: surah.title, where: surah.where, revelation: surah['arrival order']};
    }));
    protected readonly totals = computed(() => ['', ...PLACES].map((place) => {
        const rows = this.all().filter((row) => !place || row.where === place);
        const sum = (column: Column) => rows.reduce((total, row) => total + row[column], 0);
        return {
            title: !place ? 'القرآن كله' : place === PLACES[0] ? 'السور المكية' : 'السور المدنية',
            surahs: rows.length, ayat: sum('ayat'), words: sum('words'), letters: sum('letters'), average: sum('words') / sum('ayat'),
        };
    }));
    protected readonly rows = computed(() => {
        const sort = this.sort();
        const rows = this.all().filter((row) => !this.place() || row.where === this.place());
        if (sort === 'order') return rows;
        if (sort === 'revelation') return rows.sort((a, b) => a.revelation - b.revelation);
        return rows.sort((a, b) => b[sort] - a[sort] || a.id - b.id);
    });
    protected readonly most = computed(() => Math.max(1, ...this.rows().map((row) => row[this.measure()])));

    protected digits(column: Column): string {
        return column === 'average' ? '1.1-1' : '1.0-0';
    }

    protected exportSurahs(): void {
        this.exported.emit([
            ['رقم السورة', 'السورة', 'مكان النزول', 'ترتيب النزول', ...this.columns.map((column) => column.label)],
            ...this.rows().map((row) => [
                row.id, row.title, row.where, row.revelation,
                ...this.columns.map(({key}) => key === 'average' ? row.average.toFixed(2) : row[key]),
            ]),
        ]);
    }
}
