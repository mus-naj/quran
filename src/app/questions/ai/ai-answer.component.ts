import { ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, DestroyRef, effect, inject, Input, OnChanges } from '@angular/core';
import { all_ayat } from '../../core/quran-engine.mjs';
import { readAnswer } from './ai-answer.mjs';
import { AiError, askAi, ToolResult, ToolServer } from './ai-client';
import { aiErrors } from './ai-errors';
import { AiKeyService } from './ai-key.service';
import { providers } from './ai-models';

export interface AiQuestion {
    text: string;
    /** The visitor pressed the button. Opening a link must never spend the visitor's money by itself. */
    submitted: boolean;
}

export interface AiSearch {
    corpus: { verse(ref: string): unknown };
    createTools(onDownload: (percent: number | null) => void): ToolServer & { seen: Set<string> };
}

interface AnswerPoint {
    text: string;
    verses: Array<{ ref: string; label: string; href: string; text: string; repeated: boolean }>;
}

@Component({
    selector: 'ai-answer',
    templateUrl: './ai-answer.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiAnswerComponent implements OnChanges {
    private readonly keys = inject(AiKeyService);
    private readonly change = inject(ChangeDetectorRef);
    private running?: AbortController;

    @Input({ required: true }) question!: AiQuestion;
    @Input({ required: true }) search!: AiSearch;

    readonly connection = this.keys.connection;
    readonly name = computed(() => { const current = this.connection(); return current ? providers[current.provider].name : ''; });
    status: 'idle' | 'working' | 'done' = 'idle';
    answeredBy = '';
    points: AnswerPoint[] = [];
    removed = 0;
    steps: Array<ToolResult['_meta']> = [];
    download: number | null = null;
    error = '';

    constructor() {
        inject(DestroyRef).onDestroy(() => this.running?.abort());
        // «احذف المفتاح» also ends an answer that is still using the key.
        effect(() => {
            if (this.connection() || this.status !== 'working') return;
            this.stop();
            this.change.markForCheck();
        });
    }

    ngOnChanges(): void {
        this.running?.abort();
        this.reset();
        if (this.question.submitted) void this.start();
    }

    stop(): void {
        this.running?.abort();
        this.reset();
    }

    async start(): Promise<void> {
        this.running?.abort();
        this.reset();
        const running = (this.running = new AbortController());
        const { signal } = running;
        await this.keys.restore();
        const connection = this.connection();
        if (signal.aborted || !connection) return;

        this.status = 'working';
        this.answeredBy = providers[connection.provider].name;
        this.change.markForCheck();
        const update = (act: () => void) => {
            if (signal.aborted) return;
            act();
            this.change.markForCheck();
        };
        const tools = this.search.createTools((percent) => update(() => (this.download = percent)));
        const read = (text: string, arriving: boolean) => update(() => {
            const { points, removed } = readAnswer(text, { corpus: this.search.corpus, ayat: all_ayat, seen: tools.seen, arriving });
            this.points = points;
            this.removed = arriving ? 0 : removed;
        });
        try {
            const text = await askAi({
                provider: connection.provider,
                key: this.keys.key(),
                model: connection.model,
                question: this.question.text,
                tools,
                signal,
                onText: (part) => read(part, true),
                onStep: (step) => update(() => {
                    this.steps = [...this.steps, step];
                    this.points = [];
                    this.download = null;
                }),
            });
            read(text, false);
            update(() => (this.status = 'done'));
        } catch (error) {
            update(() => {
                this.points = [];
                this.status = 'idle';
                this.error = aiErrors[error instanceof AiError ? error.code : 'other'];
            });
        }
    }

    private reset(): void {
        this.status = 'idle';
        this.points = [];
        this.steps = [];
        this.removed = 0;
        this.download = null;
        this.error = '';
    }
}
