import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { describeSearch } from '../assistant/assistant-phrases.mjs';
import { SearchAssistantComponent } from '../assistant/search-assistant.component';
import { pageOf, readerLinks } from '../core/mushaf.mjs';
import { NumberDigitsDirective } from '../core/number-digits.directive';
import { PageLocation } from '../core/page-location';
import { questionsPageShown } from '../core/site-pages.mjs';
import { RelatedBlockComponent } from './related-block.component';
import { RootBlockComponent } from './root-block.component';
import { describeCounts } from './results-summary.mjs';
import { RootWordsComponent } from './root-words.component';
import { createSearchState } from './search-state.mjs';

@Component({
    selector: 'quran-search',
    standalone: true,
    imports: [FormsModule, NumberDigitsDirective, SearchAssistantComponent, RelatedBlockComponent, RootBlockComponent, RootWordsComponent],
    templateUrl: './search.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchComponent {
    private readonly location = inject(PageLocation);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);

    readonly vm = createSearchState({
        location: this.location,
        onChange: () => this.changeDetector.markForCheck(),
    });

    readonly pageOf = pageOf;
    readonly questionsPageShown = questionsPageShown;
    private linkedResults: { ayat: unknown[] }[] | undefined;
    private links: ReturnType<typeof readerLinks>;

    /** Phones only: the filters start collapsed so the verses come first. */
    readonly filtersOpen = signal(false);

    readonly searchProposal = (
        proposal: Parameters<typeof this.vm.searchProposal>[0],
        request: string,
    ): boolean => this.vm.searchProposal(proposal, request);

    /** The parts of the search that is shown, in words. */
    get searchedFor() {
        const { queryBlocks, reference, searchConfig, shouldRemoveLastHarakah } = this.vm;
        return describeSearch({
            blocks: queryBlocks,
            reference,
            settings: { ...searchConfig, removeLastHarakah: shouldRemoveLastHarakah },
        });
    }

    constructor() {
        this.location.changes
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.vm.restoreLocation(this.location.read());
                this.changeDetector.markForCheck();
            });
        this.destroyRef.onDestroy(() => this.vm.destroy());
    }

    get filteredLibrary() {
        return this.vm.libraryEntries.filter(this.vm.libraryMatchesGroup);
    }

    /** The counts of the shown results, in sentences. */
    get countsInWords() {
        return describeCounts(this.vm.resultStats, {
            crossAyah: this.vm.resultsCrossAyah,
            filtered: this.activeFilterCount > 0,
        });
    }

    get activeFilterCount() {
        return [this.vm.useResults, this.vm.useSuwar]
            .flatMap((selection) => Object.values(selection))
            .filter(Boolean).length;
    }

    /** Links to the reader that mark every ayah of the shown results, kept until the results change. */
    get readerLinks(): ReturnType<typeof readerLinks> {
        if (this.linkedResults !== this.vm.filteredAyat) {
            this.linkedResults = this.vm.filteredAyat;
            this.links = readerLinks(this.vm.filteredAyat.flatMap((result: { ayat: unknown[] }) => result.ayat));
        }
        return this.links;
    }

    /** Page links sit below the list, so bring the start of the new page into view. */
    goToPage(index: number) {
        const previous = this.vm.currentPage;
        this.vm.setPage(index);
        if (this.vm.currentPage === previous) return;
        document.getElementById('data-list')?.scrollIntoView();
    }

    importLibrary(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.item(0);
        input.value = '';
        if (file) this.vm.importLibraryFile(file);
    }

    onFrequencyScroll(event: Event) {
        this.vm.onScroll(event.currentTarget as HTMLElement);
    }

    selectInput(event: Event) {
        (event.currentTarget as HTMLInputElement).select();
    }
}
