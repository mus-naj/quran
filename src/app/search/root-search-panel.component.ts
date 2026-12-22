import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    EventEmitter,
    Input,
    OnChanges,
    Output,
    inject,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { QuranRoots } from '../core/quran-roots.mjs';
import { releaseVersion } from '../core/release';

interface Candidate {
    rootId: number;
    root: string;
    source: 'root' | 'word' | 'model';
    word: string;
    occurrences: number;
    share: number;
    probability: number;
}

interface Vowelling {
    text: string;
    rootId: number;
    root: string;
    lemma: string;
    count: number;
    formIndexes: number[];
    spellings: string[];
}

interface Form {
    id: number;
    text: string;
    count: number;
}

interface LemmaGroup {
    lemma: string;
    posLabel: string;
    count: number;
    forms: Form[];
}

interface RootDetails {
    root: string;
    letters: string;
    lemmas: LemmaGroup[];
}

interface RootIndex {
    roots: string[];
    candidates(input: string, model?: unknown): { candidates: Candidate[]; vowellings: Vowelling[]; needsModel: boolean };
    details(rootId: number): RootDetails;
}

/** What the search page runs: whole-word alternatives of the chosen forms. */
export interface RootSearchRequest {
    query: string;
    root: string;
    word: string;
}

/** The whole-word query for a list of forms, as used by the root page's search link. */
export function rootFormsQuery(forms: Form[]): string {
    const tokens = forms.map((form) => '(?<= )' + form.text + '(?= )');
    return tokens.length === 1 ? tokens[0] : '(?:' + tokens.join('|') + ')';
}

/**
 * The «بالجذر» mode of the main search page: find the root of a word (exact index, harakat
 * choices, or the in-browser model), pick its words, and let the page search for them.
 */
@Component({
    selector: 'quran-root-search-panel',
    imports: [FormsModule],
    templateUrl: './root-search-panel.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RootSearchPanelComponent implements OnChanges {
    private readonly change = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);

    /** The root search shown by the current link, if any (restored without searching again). */
    @Input() current: { root: string; word: string } | null = null;
    /** The query of the current link, to tick the forms it searches for. */
    @Input() currentQuery = '';
    @Output() readonly search = new EventEmitter<RootSearchRequest>();

    readonly examples = ['ر ح م', 'علم', 'صبر', 'يتوكلون', 'مكتبة'];

    private index?: RootIndex;
    private model?: unknown;
    private generation = 0;
    private checked = new Set<number>();
    private shownKey = '';

    input = '';
    word = '';
    ready = false;
    error = '';
    modelLoading = false;
    modelError = '';
    candidates: Candidate[] = [];
    vowellings: Vowelling[] = [];
    selected: Candidate | null = null;
    chosenVowelling: Vowelling | null = null;
    details: RootDetails | null = null;
    selectedCount = 0;
    openLemma: LemmaGroup | null = null;

    constructor() {
        void this.loadIndex();
    }

    ngOnChanges(): void {
        this.restore();
    }

    async loadIndex(): Promise<void> {
        this.error = '';
        try {
            this.index = await QuranRoots.loadIndex(async (url: string) => {
                const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
                if (!response.ok) throw new Error('Root index is unavailable');
                return response.json();
            });
            if (this.destroyRef.destroyed) return;
            this.ready = true;
            this.restore();
        } catch {
            this.error = 'تعذر تحميل فهرس الجذور. تحقق من الاتصال ثم أعد المحاولة.';
        }
        this.change.markForCheck();
    }

    find(): void {
        const word = this.input.trim().slice(0, 60);
        if (!this.ready || !word) return;
        this.show(word, true);
    }

    tryExample(text: string): void {
        this.input = text;
        this.find();
    }

    choose(candidate: Candidate | undefined, search = true): void {
        this.selected = candidate ?? null;
        if (this.chosenVowelling?.rootId !== candidate?.rootId) this.chosenVowelling = null;
        this.details = candidate ? this.index!.details(candidate.rootId) : null;
        this.openLemma = null;
        this.checked = new Set(this.forms.map((form) => form.id));
        this.update(search);
    }

    /** The word has several vowellings in the Quran: search for the one the user means. */
    chooseVowelling(vowelling: Vowelling): void {
        this.chosenVowelling = vowelling;
        this.choose(
            this.candidates.find((candidate) => candidate.rootId === vowelling.rootId),
            false,
        );
        this.checked = new Set(
            this.details?.lemmas.flatMap((group) =>
                group.forms
                    .filter((form) => group.lemma === vowelling.lemma || vowelling.formIndexes.includes(form.id))
                    .map((form) => form.id),
            ),
        );
        this.update(true);
    }

    isChecked(form: Form): boolean {
        return this.checked.has(form.id);
    }

    lemmaState(group: LemmaGroup): 'all' | 'some' | 'none' {
        const count = group.forms.filter((form) => this.checked.has(form.id)).length;
        return count === group.forms.length ? 'all' : count ? 'some' : 'none';
    }

    setForms(forms: Form[], value: boolean): void {
        for (const form of forms) {
            if (value) this.checked.add(form.id);
            else this.checked.delete(form.id);
        }
        this.update(true);
    }

    setAll(value: boolean): void {
        this.checked = new Set(value ? this.forms.map((form) => form.id) : []);
        this.update(true);
    }

    toggleLemma(group: LemmaGroup): void {
        this.openLemma = this.openLemma === group ? null : group;
    }

    /** The vowelling choices already name their roots; list the roots only when that adds something. */
    get showCandidates(): boolean {
        if (this.vowellings.length > 1)
            return this.candidates.some(
                (candidate) => !this.vowellings.some((vowelling) => vowelling.rootId === candidate.rootId),
            );
        return this.candidates.length > 1 || this.candidates[0]?.source === 'model';
    }

    get rootPageHref(): string {
        return '#!/roots?w=' + encodeURIComponent(this.word);
    }

    sourceLabel(candidate: Candidate): string {
        const percent = (value: number) => Math.round(value * 100) + '٪';
        if (candidate.source === 'root') return 'جذر';
        if (candidate.source === 'word')
            return (
                'كلمة «' + candidate.word + '» في القرآن' +
                (candidate.share < 1 ? ' (' + percent(candidate.share) + ' من مواضعها)' : '')
            );
        return 'تقدير النموذج لكلمة «' + candidate.word + '» (' + percent(candidate.probability) + ')';
    }

    private get forms(): Form[] {
        return this.details?.lemmas.flatMap((group) => group.forms) ?? [];
    }

    /** Show the root search of the current link without running it again. */
    private restore(): void {
        if (!this.ready) return;
        const key = this.current ? this.current.root + '\u0000' + this.current.word + '\u0000' + this.currentQuery : '';
        if (key === this.shownKey) return;
        this.shownKey = key;
        if (!this.current) return;
        const { root, word } = this.current;
        this.input = word || Array.from(root).join(' ');
        this.show(this.input, false);
        let candidate = this.candidates.find((c) => c.root === root);
        if (!candidate) {
            const rootId = this.index!.roots.indexOf(root);
            if (rootId < 0) return;
            candidate = { rootId, root, source: 'root', word: root, occurrences: 0, share: 1, probability: 1 };
            this.candidates = [candidate, ...this.candidates];
        }
        this.choose(candidate, false);
        const searched = new Set(
            this.forms.filter((form) => this.currentQuery.includes('(?<= )' + form.text + '(?= )')).map((form) => form.id),
        );
        if (searched.size) this.checked = searched;
        this.update(false);
        this.change.markForCheck();
    }

    private show(word: string, search: boolean): void {
        const generation = ++this.generation;
        this.word = word;
        this.modelError = '';
        this.modelLoading = false;
        this.chosenVowelling = null;
        const result = this.index!.candidates(word, this.model);
        this.candidates = result.candidates;
        this.vowellings = result.vowellings;
        this.choose(this.candidates[0], search);
        if (result.needsModel) void this.predict(word, generation, search);
    }

    private async predict(word: string, generation: number, search: boolean): Promise<void> {
        this.modelLoading = true;
        this.change.markForCheck();
        try {
            this.model = await QuranRoots.loadModel(releaseVersion);
            if (generation !== this.generation) return;
            this.candidates = this.index!.candidates(word, this.model).candidates;
            this.choose(this.candidates[0], search);
        } catch {
            if (generation !== this.generation) return;
            this.modelError = 'تعذر تحميل نموذج استخراج الجذر.';
        }
        this.modelLoading = false;
        this.change.markForCheck();
    }

    private update(search: boolean): void {
        const forms = this.forms.filter((form) => this.checked.has(form.id));
        this.selectedCount = forms.reduce((sum, form) => sum + form.count, 0);
        if (search && forms.length && this.selected) {
            const request = { query: rootFormsQuery(forms), root: this.selected.root, word: this.word };
            this.shownKey = request.root + '\u0000' + request.word + '\u0000' + request.query;
            this.search.emit(request);
        }
        this.change.markForCheck();
    }
}
