import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    Injector,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
    allJuz,
    ayahKey,
    ayatOfPage,
    formatAyat,
    foundParams,
    groupByPage,
    juzOfPage,
    mergeRanges,
    PAGE_COUNT,
    pageOf,
    parseAyat,
    parseMatch,
} from '../core/mushaf.mjs';
import { toLatin } from '../core/numerals.mjs';
import { PageLocation } from '../core/page-location';
import { all_ayat, all_suwar } from '../core/quran-engine.mjs';
import { findInMushaf, pageHref, surahHref } from './reader-search.mjs';
import { RecitationBarComponent } from './recitation-bar.component';
import { RecitationPlayer, type Track } from './recitation-player';
import { readSettings, saveSettings, SCALES } from './reader-settings.mjs';

interface Surah {
    order: number;
    title: string;
    where: string;
    'number of ayat': number;
    'arrival order': number;
}

interface Ayah {
    ID: number;
    sura_id: number;
    verse_id: number;
    text: string;
}

interface MushafPage {
    page: number;
    juz: number;
    title: string;
    ayat: Ayah[];
}

interface Place {
    label: string;
    href: string;
}

const chapters: Surah[] = all_suwar;
const ayat: Ayah[] = all_ayat;
const easternDigits = new Intl.NumberFormat('ar-EG', { useGrouping: false });

@Component({
    selector: 'quran-reader',
    standalone: true,
    imports: [FormsModule, NgTemplateOutlet, RecitationBarComponent],
    providers: [RecitationPlayer],
    templateUrl: './reader.component.html',
    styleUrl: './reader.component.css',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.night]': 'settings.night',
        '[style.--quran-scale]': 'settings.scale',
        '(document:keydown)': 'onKey($event)',
    },
})
export class ReaderComponent {
    private readonly location = inject(PageLocation);
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly change = inject(ChangeDetectorRef);
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    readonly player = inject(RecitationPlayer);
    private readonly storage = () => this.document.defaultView!.localStorage;

    readonly pageCount = PAGE_COUNT;
    readonly juzList: { juz: number; surah: number; verse: number; page: number }[] = allJuz;
    readonly surahHref: (order: number) => string = surahHref;
    readonly pageHref: (page: number) => string = pageHref;

    searchText = '';
    found: { suwar: Surah[]; places: Place[]; best?: string } = findInMushaf('');
    indexTab: 'suwar' | 'juz' = 'suwar';
    /** Open as a drawer or a menu; both are always in view on wide screens. */
    indexOpen = false;
    toolsOpen = false;
    settings: { scale: number; night: boolean; last?: Place } = readSettings(this.storage);
    /** Where the visitor stopped, offered when the reader opens without an address. */
    resume?: Place;

    /** The reader shows a whole surah, or everything on one page of the mushaf. */
    selectedSurah?: Surah;
    selectedPage?: number;
    pageRequested = false;
    pages: MushafPage[] = [];
    /** The page under the reader's eyes. */
    currentPage = 1;
    /** The ayat found by a search, listed in the link, with the parts of their text that matched. */
    foundAyat: Ayah[] = [];
    private matches = new Map<string, [number, number][]>();
    private foundPieces = new Map<Ayah, { text: string; hit: boolean }[]>();
    /** The ayat that the visitor chose by pressing their numbers, or that a link to an ayah names. */
    chosenAyat: Ayah[] = [];
    copyStatus = '';
    /** The address changes because of a press in the text, so the text must not move. */
    private inPlace = false;
    /** The ayah recited last, and whether the next place opened must show the one being recited. */
    private recited?: Ayah;
    private showRecited = false;

    private observer?: IntersectionObserver;
    private placeHolder?: ResizeObserver;
    private moved = false;

    constructor() {
        const view = this.document.defaultView!;
        const move = () => (this.moved = true);
        const gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'click'];
        for (const name of gestures) view.addEventListener(name, move, { passive: true });
        inject(DestroyRef).onDestroy(() => {
            for (const name of gestures) view.removeEventListener(name, move);
            this.observer?.disconnect();
            this.placeHolder?.disconnect();
            this.document.body.classList.remove('night-reading');
        });
        this.showNight();
        this.readLocation();
        this.location.changes
            .pipe(takeUntilDestroyed())
            .subscribe(() => this.readLocation());
        effect(() => {
            const track = this.player.current();
            untracked(() => this.follows(track));
        });
    }

    get currentJuz(): number {
        return juzOfPage(this.currentPage);
    }

    get placeTitle(): string {
        const page = this.pages.find((item) => item.page === this.currentPage);
        return this.selectedSurah ? 'سورة ' + this.selectedSurah.title : (page?.title ?? '');
    }

    get smallest(): boolean {
        return this.settings.scale === SCALES[0];
    }

    get largest(): boolean {
        return this.settings.scale === SCALES.at(-1);
    }

    /** The same place in the other view, with the same marked ayat. */
    get otherViewHref(): string {
        const found = this.foundAyat.map((ayah) => ({ ...ayah, ranges: this.matches.get(ayahKey(ayah.sura_id, ayah.verse_id)) }));
        const list = (found.length ? foundParams(found) : '') +
            (this.chosenAyat.length ? '&mark=' + formatAyat(this.chosenAyat) : '');
        return this.selectedPage
            ? '#!/surah?id=' + this.pages[0].ayat[0].sura_id + list + '#page-' + this.selectedPage
            : '#!/surah?page=' + this.currentPage + list + '#surah';
    }

    get previousSurah(): Surah | undefined {
        return chapters[this.selectedSurah!.order - 2];
    }

    get nextSurah(): Surah | undefined {
        return chapters[this.selectedSurah!.order];
    }

    surahTitle(order: number): string {
        return chapters[order - 1].title;
    }

    number(value: number): string {
        return easternDigits.format(value);
    }

    /** One page can hold the same ayah number of several surahs. */
    anchor(ayah: Ayah): string {
        return 'ayah-' + (this.selectedPage ? ayah.sura_id + '-' : '') + ayah.verse_id;
    }

    ayahHref(ayah: Ayah): string {
        const place = this.selectedPage ? 'page=' + this.selectedPage : 'id=' + ayah.sura_id;
        return '#!/surah?' + place + '#' + this.anchor(ayah);
    }

    isFound(ayah: Ayah): boolean {
        return this.foundPieces.has(ayah);
    }

    isChosen(ayah: Ayah): boolean {
        return this.chosenAyat.includes(ayah);
    }

    /** The text of an ayah, cut where a part that matched the search starts or ends. */
    pieces(ayah: Ayah): { text: string; hit: boolean }[] {
        return this.foundPieces.get(ayah) ?? [{ text: ayah.text.trim(), hit: false }];
    }

    label(ayah: Ayah): string {
        return this.selectedPage ? this.surahTitle(ayah.sura_id) + ' ' + ayah.verse_id : String(ayah.verse_id);
    }

    statisticsHref(order: number): string {
        return '#!/statistics?id=' + order;
    }

    search(text: string): void {
        this.searchText = text;
        this.found = findInMushaf(text);
        if (text.trim()) this.indexTab = 'suwar';
    }

    openBest(): void {
        if (this.found.best) this.follow(this.found.best);
    }

    /** A link to the place already open changes no address, so it only scrolls there. */
    onIndexClick(event: MouseEvent): void {
        const link = (event.target as Element).closest('a');
        if (!link || !this.plainClick(event)) return;
        event.preventDefault();
        this.follow(link.getAttribute('href')!);
    }

    private follow(href: string): void {
        this.indexOpen = false;
        const { location } = this.document;
        if (location.hash === href) this.afterRender(() => this.scroll(this.location.fragment()));
        else location.hash = href;
        this.change.markForCheck();
    }

    openIndex(): void {
        this.indexOpen = true;
        this.toolsOpen = false;
        this.afterRender(() => {
            this.showCurrentInIndex();
            this.host.querySelector<HTMLElement>('#surah-search-title')?.focus();
        });
    }

    closeIndex(): void {
        this.indexOpen = false;
        this.afterRender(() => this.host.querySelector<HTMLElement>('.index-button')?.focus());
    }

    // A method, because Angular cancels a click whose handler evaluates to false, as «toolsOpen = false» does.
    closeTools(): void {
        this.toolsOpen = false;
    }

    showTab(tab: 'suwar' | 'juz'): void {
        this.indexTab = tab;
        this.afterRender(() => this.showCurrentInIndex());
    }

    resize(step: number): void {
        const scale = SCALES[SCALES.indexOf(this.settings.scale) + step];
        if (!scale) return;
        // Keep the line being read where it is while the text around it grows or shrinks.
        const reading = [...this.host.querySelectorAll('.ayah')].find((item) => item.getBoundingClientRect().bottom > 100);
        const top = reading?.getBoundingClientRect().top ?? 0;
        this.saveSettings({ scale });
        this.afterRender(() => {
            if (reading) this.document.defaultView!.scrollBy(0, reading.getBoundingClientRect().top - top);
        });
    }

    toggleNight(): void {
        this.saveSettings({ night: !this.settings.night });
        this.showNight();
    }

    onKey(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            if (this.indexOpen) this.closeIndex();
            else if (this.toolsOpen) this.toolsOpen = false;
            else if (this.chosenAyat.length) this.choose([]);
            return;
        }
        const step = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
        const typing = (event.target as Element).closest?.('input, textarea, select');
        if (!step || typing || !this.selectedPage || this.indexOpen) return;
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const page = this.selectedPage + step;
        if (page < 1 || page > PAGE_COUNT) return;
        event.preventDefault();
        this.follow(pageHref(page));
    }

    toggleAyah(event: MouseEvent, ayah: Ayah): void {
        if (!this.plainClick(event)) return;
        event.preventDefault();
        this.choose(this.isChosen(ayah) ? this.chosenAyat.filter((item) => item !== ayah) : [...this.chosenAyat, ayah]);
    }

    choose(ayat: Ayah[]): void {
        this.copyStatus = '';
        this.rewrite({ mark: ayat.length ? formatAyat(ayat, this.selectedSurah?.order) : null });
    }

    hideFound(): void {
        this.rewrite({ ayat: null, match: null, mark: this.location.read()['mark'] ?? null });
    }

    /** Change what is marked, in the address too, without moving the text or adding a step to «back». */
    private rewrite(change: Record<string, string | null>): void {
        this.inPlace = true;
        const place = this.selectedPage ? { page: this.selectedPage } : { id: this.selectedSurah!.order };
        void this.location
            .write({ ...this.location.read(), ...place, ...change }, { replace: true, fragment: null })
            .finally(() => (this.inPlace = false));
    }

    /** Recite from the ayah at the top of the screen to the end of the surah, or page after page. */
    listen(): void {
        this.recite(this.chosenAyat.length === 1 ? this.chosenAyat[0] : this.ayahInView());
    }

    /** Recite from the one ayah chosen, or only the ayat chosen when they are several. */
    listenToChosen(): void {
        if (this.chosenAyat.length > 1) {
            this.player.play({ name: 'الآيات المحددة', ayat: this.chosenAyat });
            return;
        }
        this.recite(this.chosenAyat[0]);
        // The ayah has its look of being recited now, and the two bars together would hide half the screen of a phone.
        this.choose([]);
    }

    private recite(from: Ayah): void {
        this.recited = undefined;
        this.player.play({
            name: this.selectedPage ? 'الصفحة' : 'السورة',
            ayat: this.pages.flatMap((item) => item.ayat),
            page: this.selectedPage,
        }, from);
    }

    isRecited(ayah: Ayah): boolean {
        const track = this.player.current();
        return !!track && !track.basmala && track.ayah.ID === ayah.ID;
    }

    isBasmalaRecited(ayah: Ayah): boolean {
        const track = this.player.current();
        return !!track?.basmala && track.ayah.ID === ayah.ID;
    }

    /** Show the ayah being recited, in the surah or page that holds it. */
    openRecited(): void {
        const ayah = this.player.current()?.ayah;
        if (!ayah) return;
        if (this.element(ayah)) {
            this.scrollToRecited(ayah);
            return;
        }
        this.showRecited = true;
        const page = pageOf(ayah.sura_id, ayah.verse_id);
        this.follow(this.player.passage()!.page ? pageHref(page) : '#!/surah?id=' + ayah.sura_id + '#page-' + page);
    }

    private element(ayah: Ayah): HTMLElement | null {
        const shown = this.pages.some((item) => item.ayat.includes(ayah));
        return shown ? this.document.getElementById(this.anchor(ayah)) : null;
    }

    private ayahInView(): Ayah {
        const { innerHeight } = this.document.defaultView!;
        const shown = this.pages.flatMap((item) => item.ayat);
        const boxes = shown.map((ayah) => this.element(ayah)!.getBoundingClientRect());
        // The first one that starts below the toolbar, or the long one that fills the screen.
        let index = boxes.findIndex((box) => box.top >= 60 && box.top < innerHeight);
        if (index < 0) index = boxes.findIndex((box) => box.bottom > 60);
        return shown[Math.max(index, 0)];
    }

    /** The text goes along with the recitation, unless the visitor moved away to read something else. */
    private follows(track?: Track): void {
        const before = this.recited;
        this.recited = track?.ayah;
        if (!track || track.ayah === before) return;
        const page = this.player.passage()?.page;
        if (page && before && page !== this.selectedPage && this.selectedPage === pageOf(before.sura_id, before.verse_id)) {
            this.showRecited = true;
            void this.location.write({ page }, { replace: true, fragment: null });
            return;
        }
        const { innerHeight } = this.document.defaultView!;
        const last = before && this.element(before)?.getBoundingClientRect();
        if (before && !(last && last.bottom > 0 && last.top < innerHeight)) return;
        const box = this.element(track.ayah)?.getBoundingClientRect();
        // The player covers the lowest part of the screen.
        if (box && (box.top < 70 || box.bottom > innerHeight - 200)) this.scrollToRecited(track.ayah);
    }

    private scrollToRecited(ayah: Ayah): void {
        const calm = this.document.defaultView!.matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.moved = true;
        this.element(ayah)?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    }

    copyAyat(): Promise<void> {
        const text = this.chosenAyat.map((ayah) =>
            '﴿' + ayah.text.trim() + '﴾ [' + this.surahTitle(ayah.sura_id) + ': ' + ayah.verse_id + ']').join('\n');
        return this.copy(text, this.chosenAyat.length > 1 ? 'نُسخت الآيات' : 'نُسخت الآية');
    }

    copyLink(): Promise<void> {
        const [first] = this.chosenAyat;
        const place = this.selectedPage ? 'page=' + this.selectedPage : 'id=' + this.selectedSurah!.order;
        const href = this.chosenAyat.length === 1
            ? this.ayahHref(first)
            : '#!/surah?' + place + '&mark=' + formatAyat(this.chosenAyat, this.selectedSurah?.order);
        return this.copy(this.location.baseUrl() + href, 'نُسخ الرابط');
    }

    private async copy(text: string, done: string): Promise<void> {
        try {
            await this.document.defaultView!.navigator.clipboard.writeText(text);
            this.copyStatus = done;
        } catch {
            this.copyStatus = 'تعذّر النسخ في هذا المتصفح';
        }
        this.change.markForCheck();
    }

    scroll(target: string): void {
        this.document
            .getElementById(target)
            ?.scrollIntoView({ block: 'start' });
    }

    private plainClick(event: MouseEvent): boolean {
        return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
    }

    private afterRender(action: () => void): void {
        afterNextRender(action, { injector: this.injector });
        this.change.markForCheck();
    }

    private saveSettings(change: Partial<ReaderComponent['settings']>): void {
        this.settings = { ...this.settings, ...change };
        saveSettings(this.storage, this.settings);
    }

    private showNight(): void {
        this.document.body.classList.toggle('night-reading', this.settings.night);
    }

    private showCurrentInIndex(): void {
        const list = this.host.querySelector('#suwar-list-container');
        const current = list?.querySelector('[aria-current]');
        if (!list || !current) return;
        // Not scrollIntoView, which would move the whole page too.
        list.scrollTop += current.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 3;
    }

    private readPage(text: string): number | undefined {
        const page = toLatin(text.trim());
        return /^\d{1,3}$/.test(page) && Number(page) >= 1 && Number(page) <= PAGE_COUNT ? Number(page) : undefined;
    }

    private describe(groups: { page: number; ayat: Ayah[] }[]): MushafPage[] {
        return groups.map(({ page, ayat }) => ({
            page,
            ayat,
            juz: juzOfPage(page),
            title: [...new Set(ayat.map((ayah) => ayah.sura_id))].map((order) => this.surahTitle(order)).join('، '),
        }));
    }

    private readLocation(): void {
        const params = this.location.read();
        this.pageRequested = params['page'] !== undefined;
        const page = this.pageRequested ? this.readPage(params['page']) : undefined;
        const id = params['id'] ? toLatin(params['id']) : '1';
        const surah = !this.pageRequested && /^\d{1,3}$/.test(id) ? chapters[Number(id) - 1] : undefined;
        const opened = page !== this.selectedPage || surah !== this.selectedSurah || !this.pages.length;
        if (opened) {
            // What it still has to report is about the pages shown before.
            this.observer?.disconnect();
            this.selectedPage = page;
            this.selectedSurah = surah;
            if (page) this.pages = this.describe([{ page, ayat: ayatOfPage(page) }]);
            else this.pages = surah ? this.describe(groupByPage(ayat.filter((ayah) => ayah.sura_id === surah.order))) : [];
            this.currentPage = this.pages[0]?.page ?? 1;
        }
        const unnamed = !this.pageRequested && !params['id'];
        this.resume = unnamed ? this.settings.last : undefined;

        const shown = this.pages.flatMap((item) => item.ayat);
        const listed = (keys: Set<string>) => shown.filter((ayah) => keys.has(ayahKey(ayah.sura_id, ayah.verse_id)));
        const foundKeys: Set<string> = parseAyat(params['ayat'], surah?.order);
        this.matches = parseMatch(params['match'], foundKeys);
        this.foundAyat = listed(foundKeys);
        this.foundPieces = new Map(this.foundAyat.map((ayah) => [ayah, this.cut(ayah)]));
        const fragment = this.location.fragment();
        const target = shown.find((ayah) => this.anchor(ayah) === fragment);
        const chosen: Set<string> = parseAyat(params['mark'], surah?.order);
        // A link from the search results opens at one of the found ayat; that ayah was not chosen by the visitor.
        if (target && !this.isFound(target)) chosen.add(ayahKey(target.sura_id, target.verse_id));
        this.chosenAyat = listed(chosen);
        const inPlace = this.inPlace;
        this.change.markForCheck();
        if (!this.pages.length) {
            this.observer?.disconnect();
            return;
        }

        const named = target || fragment === 'surah' || this.pages.some((item) => 'page-' + item.page === fragment);
        const marked = this.chosenAyat[0] ?? this.foundAyat[0];
        const place = inPlace ? '' : named ? fragment : marked ? this.anchor(marked) : '';
        if (place && place !== 'surah') {
            // Known before the page is drawn, so the links of the toolbar are right from the start.
            this.currentPage = this.pages.find((item) =>
                'page-' + item.page === place || item.ayat.some((ayah) => this.anchor(ayah) === place))!.page;
        }
        // A look at a found ayah does not replace the place where the visitor stopped reading.
        const remember = !unnamed && !this.foundAyat.length && (!this.chosenAyat.length || inPlace);
        const pages = this.pages;
        const current = () => this.pages === pages && this.location.fragment() === fragment;
        this.moved = false;
        this.placeHolder?.disconnect();
        this.afterRender(() => {
            if (!current()) return;
            if (place) this.scroll(place);
            if (opened) this.showCurrentInIndex();
            this.watchPages(remember);
            const recited = this.showRecited && this.player.current()?.ayah;
            this.showRecited = false;
            if (recited) this.scrollToRecited(recited);
            else if (place) this.holdPlace(place);
        });
    }

    private cut(ayah: Ayah): { text: string; hit: boolean }[] {
        const text = ayah.text;
        const pieces: { text: string; hit: boolean }[] = [];
        let end = text.length - text.trimStart().length;
        for (const [start, stop] of mergeRanges(text, this.matches.get(ayahKey(ayah.sura_id, ayah.verse_id)) ?? [])) {
            if (start > end) pieces.push({ text: text.slice(end, start), hit: false });
            pieces.push({ text: text.slice(start, stop), hit: true });
            end = stop;
        }
        const rest = text.slice(end).trimEnd();
        return rest ? [...pieces, { text: rest, hit: false }] : pieces;
    }

    /**
     * The fonts can arrive after the text and change its height, which moves the ayah away in Safari. Until the visitor
     * does something, every change of height brings the place back.
     */
    private holdPlace(place: string): void {
        this.placeHolder = new ResizeObserver(() => {
            if (this.moved) this.placeHolder?.disconnect();
            else this.scroll(place);
        });
        this.placeHolder.observe(this.host);
    }

    /** Follow the page that crosses the upper part of the screen. */
    private watchPages(remember: boolean): void {
        this.observer?.disconnect();
        this.observer = new IntersectionObserver((entries) => {
            const entry = entries.filter((item) => item.isIntersecting).at(-1);
            if (entry) {
                this.currentPage = Number((entry.target as HTMLElement).dataset['page']);
                this.change.markForCheck();
            }
            if (remember) this.rememberPlace();
        }, { rootMargin: '-30% 0px -69% 0px' });
        for (const page of this.host.querySelectorAll('.mushaf-page')) this.observer.observe(page);
    }

    private rememberPlace(): void {
        const page = this.currentPage;
        const href = this.selectedSurah
            ? '#!/surah?id=' + this.selectedSurah.order + '#page-' + page
            : pageHref(page);
        if (this.settings.last?.href === href) return;
        const title = this.pages.find((item) => item.page === page)!.title;
        this.saveSettings({ last: { href, label: 'سورة ' + title + '، صفحة ' + page } });
    }
}
