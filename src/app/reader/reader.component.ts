import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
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
import {
    ayahKey,
    ayatOfPage,
    groupByPage,
    PAGE_COUNT,
    parseAyat,
} from '../core/mushaf.mjs';
import { toLatin } from '../core/numerals.mjs';
import { PageLocation } from '../core/page-location';
import { all_ayat, all_suwar } from '../core/quran-engine.mjs';
import { QuranQuestions } from '../core/quran-questions.mjs';

interface Surah {
    order: number;
    title: string;
}

interface Ayah {
    ID: number;
    sura_id: number;
    verse_id: number;
    text: string;
}

interface MushafPage {
    page: number;
    ayat: Ayah[];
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
    imports: [FormsModule, NgTemplateOutlet],
    templateUrl: './reader.component.html',
    styleUrl: './reader.component.css',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReaderComponent {
    private readonly location = inject(PageLocation);
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly change = inject(ChangeDetectorRef);

    readonly pageCount = PAGE_COUNT;
    searchText = '';
    searchNumber = '';
    pageNumber = '';
    pageError = false;

    /** The reader shows a whole surah, or everything on one page of the mushaf. */
    selectedSurah?: Surah;
    selectedPage?: number;
    pageRequested = false;
    pages: MushafPage[] = [];
    /** The ayat that the link lists, such as those found by a search. */
    linkedAyat: Ayah[] = [];
    private selected = new Set<string>();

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

    get pageSuwar(): Surah[] {
        const orders = new Set(this.pages.flatMap((item) => item.ayat.map((ayah) => ayah.sura_id)));
        return [...orders].map((order) => chapters[order - 1]);
    }

    surahTitle(order: number): string {
        return chapters[order - 1].title;
    }

    surahHref(order: number, fragment = 'surah'): string {
        return '#!/surah?id=' + order + '#' + fragment;
    }

    pageHref(page: number): string {
        return '#!/surah?page=' + page + '#surah';
    }

    /** This page or surah without its marked ayat. */
    get plainHref(): string {
        return this.selectedPage ? this.pageHref(this.selectedPage) : this.surahHref(this.selectedSurah!.order);
    }

    /** One page can hold the same ayah number of several surahs. */
    anchor(ayah: Ayah): string {
        return 'ayah-' + (this.selectedPage ? ayah.sura_id + '-' : '') + ayah.verse_id;
    }

    ayahHref(ayah: Ayah): string {
        const place = this.selectedPage ? 'page=' + this.selectedPage : 'id=' + ayah.sura_id;
        return '#!/surah?' + place + '#' + this.anchor(ayah);
    }

    isSelected(ayah: Ayah): boolean {
        return this.selected.has(ayahKey(ayah.sura_id, ayah.verse_id));
    }

    label(ayah: Ayah): string {
        return this.selectedPage ? this.surahTitle(ayah.sura_id) + ' ' + ayah.verse_id : String(ayah.verse_id);
    }

    openPage(): void {
        const page = this.readPage(this.pageNumber);
        this.pageError = !page;
        if (page) void this.location.write({ page }, { fragment: 'surah' });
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

    scroll(target: string): void {
        this.document
            .getElementById(target)
            ?.scrollIntoView({ block: 'start' });
    }

    private readPage(text: string): number | undefined {
        const page = toLatin(text.trim());
        return /^\d{1,3}$/.test(page) && Number(page) >= 1 && Number(page) <= PAGE_COUNT ? Number(page) : undefined;
    }

    private readLocation(): void {
        const params = this.location.read();
        this.pageRequested = params['page'] !== undefined;
        const page = this.pageRequested ? this.readPage(params['page']) : undefined;
        const id = params['id'] ? toLatin(params['id']) : '1';
        const surah = !this.pageRequested && /^\d{1,3}$/.test(id) ? chapters[Number(id) - 1] : undefined;
        if (page !== this.selectedPage || surah !== this.selectedSurah || !this.pages.length) {
            this.selectedPage = page;
            this.selectedSurah = surah;
            if (page) this.pages = [{ page, ayat: ayatOfPage(page) }];
            else this.pages = surah ? groupByPage(ayat.filter((ayah) => ayah.sura_id === surah.order)) : [];
        }
        this.pageNumber = page ? String(page) : '';
        this.pageError = false;

        const shown = this.pages.flatMap((item) => item.ayat);
        this.selected = parseAyat(params['ayat'], surah?.order);
        this.linkedAyat = shown.filter((ayah) => this.isSelected(ayah));
        const fragment = this.location.fragment();
        const target = shown.find((ayah) => this.anchor(ayah) === fragment);
        if (target) this.selected.add(ayahKey(target.sura_id, target.verse_id));
        this.change.markForCheck();

        const place = target || fragment === 'surah' ? fragment : this.linkedAyat.length ? this.anchor(this.linkedAyat[0]) : '';
        if (!place || !this.pages.length) return;
        const pages = this.pages;
        afterNextRender(
            () => {
                if (this.pages === pages && this.location.fragment() === fragment) this.scroll(place);
            },
            { injector: this.injector },
        );
    }
}
