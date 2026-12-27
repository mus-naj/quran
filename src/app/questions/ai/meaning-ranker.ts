import { DOCUMENT } from '@angular/common';
import { inject, Injectable, OnDestroy } from '@angular/core';
import { toLatin } from '../../core/numerals.mjs';
import { QuranRetrieval } from '../../core/quran-retrieval.mjs';
import { releaseVersion } from '../../core/release';

export interface RankedAyah {
    ref: string;
    score: number;
}

interface WorkerReply {
    id: number;
    progress?: { total: number; loaded: number };
    results?: RankedAyah[];
}

interface Waiting {
    resolve(results: RankedAyah[]): void;
    reject(error: Error): void;
    progress?(percent: number | null): void;
}

const timeLimit = 120_000;

/** The in-browser meaning model, shared by «ابحث بحسب المعنى» and the AI answer so that it loads once. */
@Injectable()
export class MeaningRanker implements OnDestroy {
    private readonly document = inject(DOCUMENT);
    private readonly waiting = new Map<number, Waiting>();
    private worker?: Worker;
    private lastId = 0;
    /** The model has ranked at least once, so another ranking needs no download. */
    loaded = false;

    get started(): boolean {
        return !!this.worker;
    }

    rank(
        question: string,
        { candidateRefs, signal, progress }: { candidateRefs?: Iterable<string> | null; signal?: AbortSignal; progress?: Waiting['progress'] } = {},
    ): Promise<RankedAyah[]> {
        return new Promise<RankedAyah[]>((resolve, reject) => {
            if (signal?.aborted) return reject(new Error('Cancelled'));
            const id = ++this.lastId;
            const settle = () => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', cancel);
                this.waiting.delete(id);
            };
            const cancel = () => {
                settle();
                // A download has no other way to stop. Another request may still need the model.
                if (!this.waiting.size) this.stop();
                reject(new Error('Cancelled'));
            };
            const timer = setTimeout(cancel, timeLimit);
            signal?.addEventListener('abort', cancel);
            this.waiting.set(id, {
                resolve: (results) => { settle(); resolve(results); },
                reject: (error) => { settle(); reject(error); },
                progress,
            });
            try {
                this.start().postMessage({
                    id,
                    question: toLatin(question),
                    expansion: QuranRetrieval.expansion(question),
                    ...(candidateRefs ? { candidateRefs: [...candidateRefs] } : {}),
                });
            } catch {
                this.fail();
            }
        });
    }

    ngOnDestroy(): void {
        this.fail();
    }

    private start(): Worker {
        if (this.worker) return this.worker;
        const url = 'js/quran-retrieval-worker.mjs?v=' + encodeURIComponent(releaseVersion);
        const worker = new Worker(new URL(url, this.document.baseURI), { type: 'module' });
        worker.onerror = () => this.fail();
        worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
            const request = this.waiting.get(data?.id);
            if (data?.progress) {
                const { total, loaded } = data.progress;
                const percent = total > 0 ? Math.min(100, Math.round((100 * loaded) / total)) : null;
                // The worker reports the download to the first request only.
                this.waiting.forEach((item) => item.progress?.(percent));
            } else if (request && Array.isArray(data.results)) {
                this.loaded = true;
                request.resolve(data.results);
            } else if (request) {
                request.reject(new Error('Ranking failed'));
                // The worker may be left without a model; the next request starts a new one.
                if (!this.waiting.size) this.stop();
            }
        };
        return (this.worker = worker);
    }

    private stop(): void {
        this.worker?.terminate();
        this.worker = undefined;
        this.loaded = false;
    }

    private fail(): void {
        this.stop();
        [...this.waiting.values()].forEach((request) => request.reject(new Error('The meaning model stopped')));
    }
}
