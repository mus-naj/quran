import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { SearchAssistantComponent } from '../assistant/search-assistant.component';
import { NumberDigitsDirective } from '../core/number-digits.directive';
import { PageLocation } from '../core/page-location';
import { RootSearchPanelComponent, RootSearchRequest } from './root-search-panel.component';
import { createSearchState } from './search-state.mjs';

@Component({
    selector: 'quran-search',
    standalone: true,
    imports: [FormsModule, NumberDigitsDirective, SearchAssistantComponent, RootSearchPanelComponent],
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

    readonly applyAssistantProposal = (
        proposal: Parameters<typeof this.vm.applyAssistantProposal>[0],
    ) => this.vm.applyAssistantProposal(proposal);

    constructor() {
        this.location.changes
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.vm.restoreLocation(this.location.read());
                // Opening a word search (a saved search, a shared link) leaves root mode.
                if (!this.vm.rootSearch && this.vm.userSearchQuery) this.rootMode = false;
                this.changeDetector.markForCheck();
            });
        this.destroyRef.onDestroy(() => this.vm.destroy());
    }

    /** «بالكلمات والحروف» builds a query from parts; «بالجذر» searches for the words of a root. */
    rootMode = false;

    get showRootPanel(): boolean {
        return this.rootMode || !!this.vm.rootSearch;
    }

    setMode(root: boolean) {
        if (root === this.showRootPanel) return;
        this.rootMode = root;
        // Leaving a root search starts a fresh query in the builder.
        if (!root && this.vm.rootSearch) this.vm.startNewQuery();
    }

    runRootSearch(request: RootSearchRequest) {
        this.rootMode = true;
        this.vm.runRootSearch(request.query, request.root, request.word);
    }

    get filteredLibrary() {
        return this.vm.libraryEntries.filter(this.vm.libraryMatchesGroup);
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
