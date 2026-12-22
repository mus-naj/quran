import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { toLatin } from '../core/numerals.mjs';
import { QuranQueryBuilder } from '../core/quran-engine.mjs';
import {
    type PlannerManifest,
    type PlannerSuggestion,
    type QuranPlanner,
    QuranPlannerService,
} from './quran-planner.service';

type AssistantStatus =
    | 'idle'
    | 'checking'
    | 'unavailable'
    | 'error'
    | 'loading'
    | 'ready'
    | 'thinking'
    | 'suggestion'
    | 'clarify';

interface AssistantState {
    text: string;
    status: AssistantStatus;
    message: string;
    proposal: PlannerSuggestion | null;
    consent: boolean;
    info: PlannerManifest | null;
    percent: number | null;
    megabytes: number;
}

@Component({
    selector: 'quran-search-assistant',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './search-assistant.html',
})
export class SearchAssistantComponent {
    readonly applyProposal = input.required<(proposal: PlannerSuggestion) => boolean | void>();
    private readonly service = inject(QuranPlannerService);
    private readonly destroyRef = inject(DestroyRef);
    private planner: QuranPlanner | null = null;
    private workerAbort: AbortController | null = null;
    private registryAbort: AbortController | null = null;
    // Discard late responses from cancelled downloads or superseded requests.
    private generation = 0;

    readonly state = signal<AssistantState>({
        text: '',
        status: 'idle',
        message: '',
        proposal: null,
        consent: false,
        info: null,
        percent: null,
        megabytes: 0,
    });
    readonly examples = signal([
        'اجمع ٣ كلمات بعد «ولكن»',
        'ابحث عن كلمة «رحمة» كاملة',
        'ابحث عن نص «الله»',
    ]);
    readonly preview = QuranQueryBuilder.preview;

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.registryAbort?.abort();
            this.disposeWorker();
        });
    }

    async openAssistant(): Promise<void> {
        const state = this.state();
        if (state.info || state.status === 'checking') return;
        const abort = (this.registryAbort = new AbortController());
        this.patch({ status: 'checking', message: 'جار التحقق من توفر المساعد…' });
        try {
            const info = await this.service.describe(abort.signal);
            if (this.destroyRef.destroyed) return;
            const examples = Array.isArray(info.examples)
                ? info.examples.filter((text) => typeof text === 'string' && text.length <= 640).slice(0, 14)
                : [];
            if (examples.length) this.examples.set(examples);
            const runtimeBytes = Number.isSafeInteger(info.runtime_bytes) && info.runtime_bytes! > 0
                ? info.runtime_bytes!
                : 0;
            this.patch({
                info,
                status: 'idle',
                message: '',
                megabytes: Math.ceil((info.bytes + runtimeBytes) / (1024 * 1024)),
            });
        } catch {
            if (this.destroyRef.destroyed) return;
            this.patch({
                status: 'unavailable',
                message: 'تعذر الوصول إلى المساعد. يمكنك إعادة المحاولة أو استخدام الأجزاء اليدوية.',
            });
        } finally {
            if (this.registryAbort === abort) this.registryAbort = null;
        }
    }

    setConsent(consent: boolean): void {
        this.patch({ consent });
    }

    async enableAssistant(): Promise<void> {
        const { info, status, consent } = this.state();
        if (
            !info ||
            (status !== 'idle' && status !== 'error') ||
            (info.channel === 'experimental' && !consent)
        ) return;
        if (typeof Worker !== 'function' || typeof AbortController !== 'function' || typeof WebAssembly === 'undefined') {
            this.patch({
                status: 'error',
                message: 'هذا المتصفح لا يدعم تشغيل المساعد. استخدم الأجزاء اليدوية أو متصفحاً أحدث.',
            });
            return;
        }
        const abort = (this.workerAbort = new AbortController());
        const current = ++this.generation;
        this.patch({
            status: 'loading',
            percent: null,
            message: 'جار تحميل المساعد إلى جهازك…',
        });
        try {
            const planner = await this.service.load(info, {
                signal: abort.signal,
                onProgress: (event) => {
                    if (!this.isCurrent(current)) return;
                    this.patch({
                        percent: event.percent,
                        message: event.stage === 'verify'
                            ? 'جار تحميل ملفات النموذج والتحقق منها…'
                            : 'جار تجهيز المساعد…',
                    });
                },
            });
            if (!this.isCurrent(current)) {
                planner.dispose();
                return;
            }
            this.planner = planner;
            this.patch({ status: 'ready', percent: null, message: 'المساعد جاهز على جهازك.' });
        } catch {
            if (!this.isCurrent(current)) return;
            this.disposeWorker();
            this.patch({
                status: 'error',
                percent: null,
                message: 'تعذر تشغيل المساعد على هذا الجهاز. أعد المحاولة أو استخدم الأجزاء اليدوية.',
            });
        }
    }

    cancelAssistant(): void {
        this.disposeWorker();
        this.patch({
            status: 'idle',
            percent: null,
            proposal: null,
            message: 'أُوقف المساعد. يمكنك متابعة البحث يدوياً أو تشغيله مجدداً.',
        });
    }

    changeText(text: string): void {
        this.generation++;
        this.patch({ text, proposal: null, status: 'ready', message: '' });
    }

    async askAssistant(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        const { text, status } = this.state();
        if (!this.planner || !text.trim() || text.length > 640 || status === 'thinking') return;
        const current = ++this.generation;
        this.patch({ status: 'thinking', proposal: null, message: 'جار فهم الطلب…' });
        try {
            const proposal = await this.planner.propose(toLatin(text));
            if (!this.isCurrent(current)) return;
            if (
                proposal.status !== 'suggestion' ||
                !Array.isArray(proposal.blocks) ||
                QuranQueryBuilder.compile(proposal.blocks).error
            ) {
                this.patch({
                    status: 'clarify',
                    message: (proposal.status === 'clarify' && proposal.reason) ||
                        'لم يتضح الطلب. جرّب صياغة أبسط وضع النص بين «علامتي تنصيص».',
                });
                return;
            }
            this.patch({
                status: 'suggestion',
                proposal,
                message: 'راجع الأجزاء المقترحة ثم أضفها إلى محرر البحث.',
            });
        } catch {
            if (!this.isCurrent(current)) return;
            this.disposeWorker();
            this.patch({
                status: 'error',
                message: 'تعذر إكمال الطلب. أعد تشغيل المساعد أو أكمل بالأجزاء اليدوية.',
            });
        }
    }

    applyAssistant(): void {
        const proposal = this.state().proposal;
        if (!proposal) return;
        if (this.applyProposal()(structuredClone(proposal)) === false) {
            this.patch({ message: 'تعذر تطبيق الاقتراح. يمكنك تعديل الأجزاء يدوياً.' });
            return;
        }
        this.patch({
            status: 'ready',
            proposal: null,
            message: 'أُضيفت الأجزاء إلى المحرر. عدّلها إن أردت ثم اضغط «بحث».',
        });
    }

    private patch(delta: Partial<AssistantState>): void {
        this.state.update((state) => ({ ...state, ...delta }));
    }

    private isCurrent(generation: number): boolean {
        return !this.destroyRef.destroyed && generation === this.generation;
    }

    private disposeWorker(): void {
        this.generation++;
        this.workerAbort?.abort();
        this.workerAbort = null;
        this.planner?.dispose();
        this.planner = null;
    }
}
