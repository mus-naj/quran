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
import { fillRelated, writeRelated } from '../core/related-words.mjs';
import { releaseVersion } from '../core/release';

interface RelatedWord {
    text: string;
    root: string;
    count: number;
    typed: boolean;
    chosen: boolean;
}

interface RelatedGroup {
    name: string;
    words: RelatedWord[];
}

/** The search part's state, kept on the builder block so it is saved in links and the library. */
export interface RelatedBlock {
    value: string;
    group: string;
    lemmas: string[];
    query: string;
}

/** Editor of a «كلمات متقاربة المعنى» part: the group of the typed word and which of its words to match. */
@Component({
    selector: 'quran-related-block',
    imports: [FormsModule],
    templateUrl: './related-block.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RelatedBlockComponent implements OnInit {
    private readonly change = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);

    @Input({ required: true }) block!: RelatedBlock;
    /** Id of the element that explains this field. */
    @Input() hintId = '';
    /** Told about unfinished work, so that a search can wait for it. */
    @Input() track: (work: Promise<void>) => void = () => {};
    @Output() readonly changed = new EventEmitter<void>();

    private index?: unknown;

    ready = false;
    error = '';
    groups: RelatedGroup[] = [];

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
            this.restore();
        } catch {
            this.error = 'تعذر تحميل فهرس الكلمات. تحقق من الاتصال ثم أعد المحاولة.';
        }
        this.change.markForCheck();
    }

    /** A saved part keeps its exact query, even if its group has changed since. */
    private restore(): void {
        const { group, lemmas, query } = this.block;
        this.groups = fillRelated(this.block, this.index, { groupName: group, chosen: query ? lemmas : null });
        if (query) Object.assign(this.block, { group, lemmas, query });
    }

    get selected(): RelatedGroup | undefined {
        return this.groups.find((group) => group.name === this.block.group);
    }

    get chosenCount(): number {
        return this.selected?.words.filter((word) => word.chosen).length ?? 0;
    }

    typed(value: string): void {
        this.block.value = value;
        if (this.index) this.groups = fillRelated(this.block, this.index);
        else Object.assign(this.block, { group: '', lemmas: [], query: '' });
        this.changed.emit();
    }

    pick(group: RelatedGroup): void {
        writeRelated(this.block, group);
        this.changed.emit();
    }

    toggle(word: RelatedWord): void {
        word.chosen = !word.chosen;
        this.pick(this.selected!);
    }

    setAll(value: boolean): void {
        for (const word of this.selected!.words) word.chosen = value;
        this.pick(this.selected!);
    }
}
