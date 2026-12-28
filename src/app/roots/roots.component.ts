import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { PageLocation } from '../core/page-location';
import { all_ayat, all_suwar, QuranSearchLink } from '../core/quran-engine.mjs';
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
    expanded?: boolean;
}

interface RootDetails {
    letters: string;
    lemmas: LemmaGroup[];
}

interface RootAyah {
    index: number;
    sura: number;
    verse: number;
    href: string;
    parts: Array<{ text: string; mark: boolean }>;
}

interface RootIndex {
    candidates(input: string, model?: unknown): { candidates: Candidate[]; vowellings: Vowelling[]; needsModel: boolean };
    details(rootId: number): RootDetails;
}

const pageSize = 40;
const formLimit = 12;

@Component({
    selector: 'quran-roots',
    imports: [FormsModule],
    templateUrl: './roots.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RootsComponent {
    private readonly location = inject(PageLocation);
    private readonly change = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);

    private index?: RootIndex;
    private model?: unknown;
    // Discard a model reply that belongs to an earlier word.
    private generation = 0;
    private checked = new Set<number>();

    readonly examples = ['علم', 'عَلِمَ', 'يعلمون', 'مكتبة', 'استغفار', 'ر ح م', 'ملك'];
    readonly formLimit = formLimit;

    input = '';
    submitted = '';
    ready = false;
    /** The user asked before the index arrived; answer as soon as it does. */
    waiting = false;
    error = '';
    modelLoading = false;
    modelError = '';
    candidates: Candidate[] = [];
    vowellings: Vowelling[] = [];
    selected: Candidate | null = null;
    chosenVowelling: Vowelling | null = null;
    details: RootDetails | null = null;
    ayat: RootAyah[] = [];
    shown = pageSize;
    selectedCount = 0;
    searchHref = '';

    constructor() {
        this.location.changes.pipe(takeUntilDestroyed()).subscribe(() => this.readLocation());
        void this.loadIndex();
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
            if (this.waiting) this.find();
            else this.readLocation();
        } catch {
            this.waiting = false;
            this.error = 'تعذر تحميل فهرس الجذور. تحقق من الاتصال ثم أعد المحاولة.';
        }
        this.change.markForCheck();
    }

    find(): void {
        const word = this.input.trim();
        this.waiting = false;
        if (!word) return;
        if (!this.ready) {
            if (this.error) void this.loadIndex();
            this.waiting = true;
            return;
        }
        this.show(word);
        void this.location.write({ w: word });
    }

    tryExample(text: string): void {
        this.input = text;
        this.find();
    }

    choose(candidate: Candidate | undefined): void {
        this.selected = candidate ?? null;
        if (this.chosenVowelling?.rootId !== candidate?.rootId) this.chosenVowelling = null;
        this.details = candidate ? this.index!.details(candidate.rootId) : null;
        this.setAll(true);
    }

    /** The word has several vowellings in the Quran: the user picks the one they mean. */
    chooseVowelling(vowelling: Vowelling): void {
        this.chosenVowelling = vowelling;
        this.choose(this.candidates.find((candidate) => candidate.rootId === vowelling.rootId));
        // Show that word's ayat first; "تحديد كل الصيغ" brings back the whole root.
        this.checked = new Set(
            this.details?.lemmas.flatMap((group) =>
                group.forms
                    .filter((form) => group.lemma === vowelling.lemma || vowelling.formIndexes.includes(form.id))
                    .map((form) => form.id),
            ),
        );
        this.refreshAyat();
    }

    isChecked(form: Form): boolean {
        return this.checked.has(form.id);
    }

    lemmaChecked(group: LemmaGroup): boolean {
        return group.forms.every((form) => this.checked.has(form.id));
    }

    setForms(forms: Form[], value: boolean): void {
        for (const form of forms) {
            if (value) this.checked.add(form.id);
            else this.checked.delete(form.id);
        }
        this.refreshAyat();
    }

    setAll(value: boolean): void {
        this.checked.clear();
        this.setForms(this.forms, value);
    }

    visibleForms(group: LemmaGroup): Form[] {
        return group.expanded ? group.forms : group.forms.slice(0, formLimit);
    }

    showMore(): void {
        this.shown += pageSize;
    }

    suraName(order: number): string {
        return 'سورة ' + all_suwar[order - 1].title + '،';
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
            return (
                'كلمة «' + candidate.word + '» في القرآن' +
                (candidate.share < 1 ? ' (' + percent(candidate.share) + ' من مواضعها)' : '')
            );
        return 'تقدير النموذج لكلمة «' + candidate.word + '» (' + percent(candidate.probability) + ')';
    }

    private get forms(): Form[] {
        return this.details?.lemmas.flatMap((group) => group.forms) ?? [];
    }

    private readLocation(): void {
        if (!this.ready) return;
        const word = (this.location.read()['w'] || '').trim().slice(0, 60);
        if (word === this.submitted) return;
        this.input = word;
        this.show(word);
        this.change.markForCheck();
    }

    private show(word: string): void {
        const generation = ++this.generation;
        this.submitted = word;
        this.modelError = '';
        this.modelLoading = false;
        this.chosenVowelling = null;
        const result = this.index!.candidates(word, this.model);
        this.candidates = result.candidates;
        this.vowellings = result.vowellings;
        this.choose(this.candidates[0]);
        if (result.needsModel) void this.predict(word, generation);
    }

    private async predict(word: string, generation: number): Promise<void> {
        this.modelLoading = true;
        try {
            this.model = await QuranRoots.loadModel(releaseVersion);
            if (generation !== this.generation) return;
            this.candidates = this.index!.candidates(word, this.model).candidates;
            this.choose(this.candidates[0]);
        } catch {
            if (generation !== this.generation) return;
            this.modelError = 'تعذر تحميل نموذج استخراج الجذر.';
        }
        this.modelLoading = false;
        this.change.markForCheck();
    }

    private refreshAyat(): void {
        const forms = this.forms.filter((form) => this.checked.has(form.id));
        this.ayat = QuranRoots.ayatFor(forms, all_ayat);
        this.selectedCount = forms.reduce((sum, form) => sum + form.count, 0);
        this.shown = pageSize;
        const lemmas = this.details?.lemmas.filter((group) => group.forms.some((form) => this.checked.has(form.id))) ?? [];
        this.searchHref = forms.length
            ? '#!/search?q=' + QuranSearchLink.encode(
                  QuranRoots.searchParameters(
                      forms,
                      this.selected?.root,
                      this.submitted,
                      lemmas.length === this.details?.lemmas.length ? [] : lemmas.map((group) => group.lemma),
                  ),
              )
            : '';
    }
}
