import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    EventEmitter,
    Input,
    OnInit,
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
    share: number;
    probability: number;
}

interface Vowelling {
    text: string;
    rootId: number;
    root: string;
    lemma: string;
    count: number;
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

/** The search part's state, kept on the builder block so it is saved in links and the library. */
export interface RootBlock {
    value: string;
    root: string;
    lemmas: string[];
    query: string;
}

/** Whole-word alternatives of the given words (exact vowelling), as QuranSearchBlocks expects. */
export function rootFormsQuery(forms: Form[]): string {
    return QuranRoots.formsQuery(forms);
}

/** Editor of a «كلمات من جذر» part: the root of the typed word and which of its words to match. */
@Component({
    selector: 'quran-root-block',
    imports: [FormsModule],
    templateUrl: './root-block.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RootBlockComponent implements OnInit {
    private readonly change = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);

    @Input({ required: true }) block!: RootBlock;
    @Input() label = 'الجذر أو أي كلمة';
    /** Id of the element that explains this field. */
    @Input() hintId = '';
    /** Whether the part can go back to the typed word alone. */
    @Input() canUnwiden = true;
    /** Told about unfinished work, so that a search can wait for it. */
    @Input() track: (work: Promise<void>) => void = () => {};
    @Output() readonly changed = new EventEmitter<void>();
    /** «كل كلمات الجذر» unticked: back to matching the typed word only. */
    @Output() readonly plainWord = new EventEmitter<void>();

    private index?: RootIndex;
    private model?: unknown;
    private generation = 0;
    private checked = new Set<string>();

    ready = false;
    error = '';
    modelLoading = false;
    candidates: Candidate[] = [];
    vowellings: Vowelling[] = [];
    selected: Candidate | null = null;
    details: RootDetails | null = null;
    selectedCount = 0;

    ngOnInit(): void {
        this.loadIndex();
    }

    loadIndex(): void {
        this.track(this.load());
    }

    private async load(): Promise<void> {
        this.error = '';
        try {
            this.index = await QuranRoots.loadIndex(async (url: string) => {
                const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
                if (!response.ok) throw new Error('Root index is unavailable');
                return response.json();
            });
            if (this.destroyRef.destroyed) return;
            this.ready = true;
            this.resolve(false);
        } catch {
            this.error = 'تعذر تحميل فهرس الجذور. تحقق من الاتصال ثم أعد المحاولة.';
        }
        this.change.markForCheck();
    }

    typed(value: string): void {
        this.block.value = value;
        this.resolve(true);
        this.changed.emit();
    }

    choose(candidate: Candidate | undefined, lemmas: string[] = []): void {
        this.selected = candidate ?? null;
        this.details = candidate ? this.index!.details(candidate.rootId) : null;
        const names = this.details?.lemmas.map((group) => group.lemma) ?? [];
        const wanted = lemmas.filter((lemma) => names.includes(lemma));
        this.checked = new Set(wanted.length ? wanted : names);
        this.store();
    }

    /** The word has several vowellings in the Quran: match the word the user means. */
    chooseVowelling(vowelling: Vowelling): void {
        this.choose(
            this.candidates.find((candidate) => candidate.rootId === vowelling.rootId),
            [vowelling.lemma],
        );
        this.changed.emit();
    }

    pick(candidate: Candidate): void {
        this.choose(candidate);
        this.changed.emit();
    }

    isChosen(vowelling: Vowelling): boolean {
        return this.selected?.rootId === vowelling.rootId && this.checked.size === 1 && this.checked.has(vowelling.lemma);
    }

    get isOneWord(): boolean {
        return /^\S+$/.test((this.block.value || '').trim());
    }

    get checkedCount(): number {
        return this.checked.size;
    }

    formsTitle(group: LemmaGroup): string {
        return group.forms.map((form) => form.text).join('، ');
    }

    isChecked(group: LemmaGroup): boolean {
        return this.checked.has(group.lemma);
    }

    toggle(group: LemmaGroup): void {
        if (this.checked.has(group.lemma)) this.checked.delete(group.lemma);
        else this.checked.add(group.lemma);
        this.store();
        this.changed.emit();
    }

    setAll(value: boolean): void {
        this.checked = new Set(value ? (this.details?.lemmas.map((group) => group.lemma) ?? []) : []);
        this.store();
        this.changed.emit();
    }

    /** The vowelling choices already name their roots; list the roots only when that adds something. */
    get showCandidates(): boolean {
        if (this.vowellings.length > 1)
            return this.candidates.some(
                (candidate) => !this.vowellings.some((vowelling) => vowelling.rootId === candidate.rootId),
            );
        return this.candidates.length > 1 || this.candidates[0]?.source === 'model';
    }

    sourceLabel(candidate: Candidate): string {
        const percent = (value: number) => Math.round(value * 100) + '٪';
        if (candidate.source === 'root') return 'جذر';
        if (candidate.source === 'word')
            return 'من كلمة قرآنية' + (candidate.share < 1 ? ' (' + percent(candidate.share) + ')' : '');
        return 'تقدير النموذج (' + percent(candidate.probability) + ')';
    }

    /** Find the root of the typed word; on restore keep the saved root and words. */
    private resolve(fresh: boolean): void {
        if (!this.index) return;
        const generation = ++this.generation;
        const word = (this.block.value || '').trim().slice(0, 60);
        this.modelLoading = false;
        if (!word) {
            this.candidates = [];
            this.vowellings = [];
            this.choose(undefined);
            return;
        }
        const result = this.index.candidates(word, this.model);
        this.candidates = result.candidates;
        this.vowellings = result.vowellings;
        const saved = fresh ? '' : this.block.root;
        if (saved) {
            let candidate = this.candidates.find((c) => c.root === saved);
            const rootId = this.index.roots.indexOf(saved);
            if (!candidate && rootId >= 0) {
                candidate = { rootId, root: saved, source: 'root', word, share: 1, probability: 1 };
                this.candidates = [candidate, ...this.candidates];
            }
            const savedQuery = this.block.query;
            this.choose(candidate, this.block.lemmas);
            // A link may search for some words only (e.g. from the roots page): keep its exact query.
            if (savedQuery) this.block.query = savedQuery;
            return;
        }
        this.choose(this.candidates[0]);
        if (result.needsModel) this.track(this.predict(word, generation));
    }

    private async predict(word: string, generation: number): Promise<void> {
        this.modelLoading = true;
        this.change.markForCheck();
        try {
            this.model = await QuranRoots.loadModel(releaseVersion);
            if (generation !== this.generation) return;
            this.candidates = this.index!.candidates(word, this.model).candidates;
            this.choose(this.candidates[0]);
            this.changed.emit();
        } catch {
            if (generation !== this.generation) return;
            this.error = 'تعذر تحميل نموذج استخراج الجذر.';
        }
        this.modelLoading = false;
        this.change.markForCheck();
    }

    /** Write the root, the chosen words and their query onto the block. */
    private store(): void {
        const groups = this.details?.lemmas ?? [];
        const chosen = groups.filter((group) => this.checked.has(group.lemma));
        const forms = chosen.flatMap((group) => group.forms);
        this.block.root = this.selected?.root ?? '';
        this.block.lemmas = chosen.length === groups.length ? [] : chosen.map((group) => group.lemma);
        this.block.query = forms.length ? rootFormsQuery(forms) : '';
        this.selectedCount = forms.reduce((sum, form) => sum + form.count, 0);
        this.change.markForCheck();
    }
}
