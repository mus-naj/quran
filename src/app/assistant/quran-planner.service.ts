import { DOCUMENT, inject, Injectable } from '@angular/core';
import { releaseVersion } from '../core/release';

type Channel = 'experimental' | 'approved';

export interface PlannerManifest {
    version: number;
    channel: Channel;
    model: string;
    client: string;
    bytes: number;
    runtime_bytes?: number;
    examples?: string[];
}

export interface PlannerBlock {
    type: string;
    [key: string]: unknown;
}

export interface PlannerSuggestion {
    status: 'suggestion';
    blocks: PlannerBlock[];
    reference?: { surah: number | null; ayah: number | 'last' | null };
    settings?: {
        searchFromBeginning?: boolean;
        searchOnEnd?: boolean;
        removeLastHarakah?: boolean;
        wordMatch?: string;
    };
}

interface PlannerClarification {
    status: 'clarify';
    reason?: string;
}

interface Progress {
    percent: number | null;
    stage: string;
}

interface PlannerLoadOptions {
    signal: AbortSignal;
    onProgress: (progress: Progress) => void;
}

export interface QuranPlanner {
    propose(text: string): Promise<PlannerSuggestion | PlannerClarification>;
    dispose(): void;
}

interface PlannerRuntime {
    createPlanner(
        model: string,
        options: PlannerLoadOptions & { experimental: boolean; requestTimeout: number },
    ): Promise<QuranPlanner>;
}

@Injectable({ providedIn: 'root' })
export class QuranPlannerService {
    private readonly document = inject(DOCUMENT);

    async describe(signal: AbortSignal): Promise<PlannerManifest> {
        const registry = new URL(
            'models/planner.json?v=' + encodeURIComponent(releaseVersion),
            this.document.baseURI,
        );
        const response = await fetch(registry, { signal, cache: 'no-store', mode: 'same-origin' });
        if (!response.ok) throw new Error('Could not load assistant registry');
        const info: PlannerManifest = await response.json();
        if (
            !info ||
            ![1, 2].includes(info.version) ||
            !['experimental', 'approved'].includes(info.channel) ||
            !Number.isSafeInteger(info.bytes) ||
            info.bytes < 1 ||
            info.bytes > 80 * 1024 * 1024
        ) {
            throw new Error('Invalid assistant manifest');
        }
        this.localURL(info.model);
        this.localURL(info.client);
        return info;
    }

    async load(info: PlannerManifest, options: PlannerLoadOptions): Promise<QuranPlanner> {
        const runtimeUrl = this.localURL(info.client);
        const modelUrl = this.localURL(info.model);
        const runtime: PlannerRuntime = await import(/* @vite-ignore */ runtimeUrl);
        // Cancellation can occur while the browser resolves the dynamic import.
        options.signal.throwIfAborted();
        return runtime.createPlanner(modelUrl, {
            ...options,
            experimental: info.channel === 'experimental',
            requestTimeout: 60_000,
        });
    }

    private localURL(path: string): string {
        if (
            typeof path !== 'string' ||
            !/^models\/[a-zA-Z0-9_./-]+$/.test(path) ||
            path.includes('..')
        ) {
            throw new Error('Invalid assistant asset path');
        }
        const url = new URL(path, this.document.baseURI);
        if (url.origin !== this.document.location.origin) {
            throw new Error('Assistant assets must be on the same origin');
        }
        return url.href;
    }
}
