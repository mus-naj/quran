import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    inject,
    Injector,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { toLatin } from '../core/numerals.mjs';
import { PageLocation } from '../core/page-location';
import { all_ayat, all_suwar } from '../core/quran-engine.mjs';
import { QuranQuestions } from '../core/quran-questions.mjs';

interface Surah {
    order: number;
    title: string;
}

interface Ayah {
    sura_id: number;
    verse_id: number;
    text: string;
}

const chapters: Surah[] = all_suwar;
const ayat: Ayah[] = all_ayat;
const chapterNames = new Map(
    chapters.map((surah) => [
        surah.order,
        QuranQuestions.normalize(surah.title),
    ]),
);

@Component({
    selector: 'quran-reader',
    standalone: true,
    imports: [FormsModule],
    templateUrl: './reader.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReaderComponent {
    private readonly location = inject(PageLocation);
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly change = inject(ChangeDetectorRef);

    searchText = '';
    searchNumber = '';
    selectedSurah?: Surah;
    verses: Ayah[] = [];

    constructor() {
        this.readLocation();
        this.location.changes
            .pipe(takeUntilDestroyed())
            .subscribe(() => this.readLocation());
    }

    get filteredSuwar(): Surah[] {
        const text = this.searchText.trim();
        const name = QuranQuestions.normalize(text);
        const number = toLatin(this.searchNumber.trim());
        return chapters.filter(
            (surah) =>
                (!text ||
                    (!!name &&
                        chapterNames.get(surah.order)?.includes(name))) &&
                (!number ||
                    (/^\d{1,3}$/.test(number) &&
                        surah.order === Number(number))),
        );
    }

    surahHref(order: number, fragment = 'surah'): string {
        return '#!/surah?id=' + order + '#' + fragment;
    }

    statisticsHref(order: number): string {
        return '#!/statistics?id=' + order;
    }

    scrollIfCurrent(event: MouseEvent, target: string): void {
        if (
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
        )
            return;
        if (this.location.fragment() === target) this.scroll(target);
    }

    private readLocation(): void {
        const raw = this.location.read()['id'];
        const id = raw ? toLatin(raw) : '1';
        const current = /^\d{1,3}$/.test(id)
            ? chapters[Number(id) - 1]
            : undefined;
        if (current !== this.selectedSurah) {
            this.selectedSurah = current;
            this.verses = current
                ? ayat.filter((ayah) => ayah.sura_id === current.order)
                : [];
        }
        this.change.markForCheck();
        const fragment = this.location.fragment();
        if (current && fragment && /^(?:surah|ayah-\d{1,3})$/.test(fragment))
            afterNextRender(
                () => {
                    if (
                        this.selectedSurah === current &&
                        this.location.fragment() === fragment
                    )
                        this.scroll(fragment);
                },
                { injector: this.injector },
            );
    }

    private scroll(fragment: string): void {
        this.document
            .getElementById(fragment)
            ?.scrollIntoView({ block: 'start' });
    }
}
