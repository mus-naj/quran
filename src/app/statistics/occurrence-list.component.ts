import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { all_suwar } from '../core/quran-engine.mjs';
import { counted } from '../search/results-summary.mjs';
import { Occurrence } from './statistics-data';

const FIRST = 10;
const MORE = 20;
const TIMES = ['مرة واحدة', 'مرتين', 'مرات', 'مرة', 'مرة'];

/** The ayat where a word, a phrase or a root occurs, with the occurrences marked. */
@Component({
    selector: 'quran-occurrence-list',
    template: `
        @for (verse of shown(); track verse.verse_id) {
            <article>
                <p [innerHTML]="verse.html"></p>
                <a [href]="'#!/surah?id=' + verse.sura_id + '#ayah-' + verse.verse_id">سورة {{ title(verse) }} - الآية {{ verse.verse_id }}</a>
                @if (verse.count > 1) { <small> · {{ times(verse.count) }}</small> }
            </article>
        }
        @if (occurrences().length > limit()) {
            <button type="button" (click)="more()">عرض المزيد من الآيات</button>
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OccurrenceListComponent {
    readonly occurrences = input.required<Occurrence[]>();
    // Another word starts from its first ayat.
    protected readonly limit = linkedSignal({source: this.occurrences, computation: () => FIRST});
    protected readonly shown = computed(() => this.occurrences().slice(0, this.limit()));

    protected more(): void {
        this.limit.update((limit) => limit + MORE);
    }

    protected title(verse: Occurrence): string {
        return all_suwar[verse.sura_id - 1].title;
    }

    protected times(count: number): string {
        return counted(count, TIMES);
    }
}
