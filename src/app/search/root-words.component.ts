import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    EventEmitter,
    Input,
    Output,
    inject,
} from '@angular/core';
import { QuranRoots } from '../core/quran-roots.mjs';
import { QuranSearchBlocks } from '../core/quran-engine.mjs';
import { releaseVersion } from '../core/release';
import { rootFormsQuery } from './root-block.component';

interface Candidate {
    rootId: number;
    root: string;
    occurrences: number;
}

interface RootIndex {
    roots: string[];
    candidates(input: string, model?: unknown): { candidates: Candidate[]; needsModel: boolean };
    details(rootId: number): { lemmas: { forms: { id: number; text: string; count: number }[] }[] };
}

/** One widened word, as QuranSearchBlocks reads it from block.rootWords. */
export interface RootWord {
    field: string;
    word: number;
    text: string;
    root: string;
    query: string;
}

interface WidenableBlock {
    type: string;
    rootWords?: RootWord[];
    [key: string]: unknown;
}

/**
 * «كل كلمات الجذر» for the words of one phrase field: each typed word can be widened to every Quran word
 * of its root, while the rest of the phrase and the other parts stay as they are.
 */
@Component({
    selector: 'quran-root-words',
    templateUrl: './root-words.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RootWordsComponent {
    private readonly change = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    private static index?: RootIndex;
    private static model?: unknown;

    @Input({ required: true }) block!: WidenableBlock;
    /** 'value', 'endValue' or 'choice:N'. */
    @Input({ required: true }) field!: string;
    /** The field's text, so the words update as the user types. */
    @Input() text = '';
    /** Told about unfinished work, so that a search can wait for it. */
    @Input() track: (work: Promise<void>) => void = () => {};
    @Output() readonly changed = new EventEmitter<void>();

    busy = -1;
    error = '';

    get words(): string[] {
        return QuranSearchBlocks.fieldWords(this.text);
    }

    entry(index: number): RootWord | undefined {
        return (QuranSearchBlocks.activeRootWords(this.block) as RootWord[]).find(
            (entry) => entry.field === this.field && entry.word === index,
        );
    }

    letters(root: string): string {
        return Array.from(root).join(' ');
    }

    /** Other roots the word may come from, for the choice beside a widened word. */
    candidates(entry: RootWord): Candidate[] {
        const index = RootWordsComponent.index;
        if (!index) return [];
        const found = index.candidates(entry.text, RootWordsComponent.model).candidates;
        if (!found.some((candidate) => candidate.root === entry.root)) {
            const rootId = index.roots.indexOf(entry.root);
            if (rootId >= 0) found.unshift({ rootId, root: entry.root, occurrences: 0 });
        }
        return found;
    }

    toggle(index: number): void {
        const word = this.words[index];
        if (!word || this.busy >= 0) return;
        if (this.entry(index)) {
            this.setEntry(index, null);
            return;
        }
        this.track(this.widen(index, word));
    }

    private async widen(index: number, word: string): Promise<void> {
        this.busy = index;
        this.error = '';
        this.change.markForCheck();
        try {
            const roots = await this.loadIndex();
            let result = roots.candidates(word, RootWordsComponent.model);
            if (!result.candidates.length && result.needsModel) {
                RootWordsComponent.model = await QuranRoots.loadModel(releaseVersion);
                result = roots.candidates(word, RootWordsComponent.model);
            }
            if (this.destroyRef.destroyed) return;
            const best = result.candidates[0];
            if (best && this.words[index] === word) this.setEntry(index, this.entryFor(index, word, best.rootId));
            else if (!best) this.error = 'لم يُعثر على جذر للكلمة «' + word + '».';
        } catch {
            this.error = 'تعذر تحميل فهرس الجذور. تحقق من الاتصال ثم أعد المحاولة.';
        }
        this.busy = -1;
        this.change.markForCheck();
    }

    chooseRoot(entry: RootWord, root: string): void {
        const index = RootWordsComponent.index;
        const rootId = index ? index.roots.indexOf(root) : -1;
        if (rootId >= 0) this.setEntry(entry.word, this.entryFor(entry.word, entry.text, rootId));
    }

    private entryFor(word: number, text: string, rootId: number): RootWord {
        const index = RootWordsComponent.index!;
        const forms = index.details(rootId).lemmas.flatMap((group) => group.forms);
        return { field: this.field, word, text, root: index.roots[rootId], query: rootFormsQuery(forms) };
    }

    /** Replace this word's entry, dropping entries whose word is no longer typed at its place. */
    private setEntry(word: number, entry: RootWord | null): void {
        const active = QuranSearchBlocks.activeRootWords(this.block) as RootWord[];
        const kept = active.filter((other) => !(other.field === this.field && other.word === word));
        if (entry) kept.push(entry);
        if (kept.length) this.block.rootWords = kept;
        else delete this.block.rootWords;
        this.change.markForCheck();
        this.changed.emit();
    }

    private async loadIndex(): Promise<RootIndex> {
        if (!RootWordsComponent.index) {
            RootWordsComponent.index = await QuranRoots.loadIndex(async (url: string) => {
                const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
                if (!response.ok) throw new Error('Root index is unavailable');
                return response.json();
            });
        }
        return RootWordsComponent.index!;
    }
}
