import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { all_ayat } from '../core/quran-engine.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { releaseVersion } from '../core/release';
import { counted } from '../search/results-summary.mjs';
import { OccurrenceListComponent } from './occurrence-list.component';
import { RootData, rootOccurrences, RootRow, Statistics, surahRoots } from './statistics-data';

type Sort = 'frequency' | 'distinctive' | 'alphabetical';
const PAGE = 20;
const TIMES = ['مرة واحدة', 'مرتين', 'مرات', 'مرة', 'مرة'];
const AYAT = ['آية واحدة', 'آيتين', 'آيات', 'آية', 'آية'];

/** The roots of the words of a surah, compared with the whole Quran. */
@Component({
    selector: 'quran-surah-roots',
    imports: [DecimalPipe, FormsModule, OccurrenceListComponent],
    templateUrl: './surah-roots.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SurahRootsComponent {
    readonly stats = input.required<Statistics>();
    readonly surah = input.required<number>();
    readonly selected = input<string | null>(null);
    readonly rootSelect = output<string | null>();
    readonly exported = output<Array<Array<string | number>>>();

    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly data = signal<RootData | null>(null);
    protected readonly error = signal(false);
    protected readonly filter = signal('');
    protected readonly sort = signal<Sort>('frequency');

    protected readonly all = computed(() => {
        const data = this.data();
        return data && surahRoots(data, all_ayat, this.surah());
    });
    protected readonly rows = computed(() => {
        const needle = QuranRoots.normalizeWord(this.filter());
        const rows = (this.all() ?? []).filter((row) => QuranRoots.normalizeWord(row.root).includes(needle));
        if (this.sort() === 'alphabetical') return rows.sort((a, b) => a.root.localeCompare(b.root));
        return this.sort() === 'distinctive' ? rows.sort((a, b) => b.distinctiveness - a.distinctiveness) : rows;
    });
    protected readonly limit = linkedSignal({source: this.rows, computation: () => PAGE});
    protected readonly most = computed(() => Math.max(1, ...this.rows().map((row) => row.count)));
    protected readonly active = computed(() => this.all()?.find((row) => row.root === this.selected()) ?? null);
    protected readonly occurrences = computed(() => {
        const row = this.active();
        return row ? rootOccurrences(this.stats(), row) : [];
    });

    constructor() {
        void this.load();
        effect(() => {
            if (this.active()) untracked(() => this.host.querySelector('.stats-occurrences')?.scrollIntoView({block: 'start'}));
        });
    }

    protected async load(): Promise<void> {
        this.error.set(false);
        try {
            const index = await QuranRoots.loadIndex(async (url: string) => {
                const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
                if (!response.ok) throw new Error('Root index is unavailable');
                return response.json();
            });
            this.data.set(index.data);
        } catch {
            this.error.set(true);
        }
    }

    protected letters(root: string): string {
        return Array.from(root).join(' ');
    }

    protected rootLink(root: string): string {
        return '#!/roots?w=' + encodeURIComponent(this.letters(root));
    }

    protected more(): void {
        this.limit.update((limit) => limit + PAGE);
    }

    protected times(count: number): string {
        return counted(count, TIMES);
    }

    protected ayat(count: number): string {
        return counted(count, AYAT);
    }

    protected exportRoots(): void {
        this.exported.emit([
            ['الجذر', 'مواضعه في السورة', 'مواضعه في القرآن', 'صيغه في السورة', 'أرقام الآيات'],
            ...this.rows().map((row: RootRow) => [
                row.root, row.count, row.quranCount, row.forms.map((form) => form.text).join('، '),
                [...new Set(row.places.map(([verse]) => verse))].sort((a, b) => a - b).join('، '),
            ]),
        ]);
    }
}
