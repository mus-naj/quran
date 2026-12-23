import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { toLatin } from '../core/numerals.mjs';
// The builder's parts plus root words; see QuranSearchBlocks.
import { QuranSearchBlocks as QuranQueryBuilder } from '../core/quran-engine.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { releaseVersion } from '../core/release';
import { askForRoots, canChooseRoots, chooseRoots, readRequest, simpleProposal } from './assistant-roots.mjs';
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

interface ChosenRoot {
    text: string;
    root: string;
    letters: string;
    reason: 'asked' | 'absent';
    guessed: boolean;
}

interface RootChoice {
    proposal: PlannerSuggestion;
    chosen: ChosenRoot[];
    missing: string[];
    unsupported: boolean;
}

type RequestReading = ReturnType<typeof readRequest>;

interface AssistantState {
    text: string;
    status: AssistantStatus;
    message: string;
    proposal: PlannerSuggestion | null;
    /** The same proposal with every word as typed. */
    literalProposal: PlannerSuggestion | null;
    /** The words that the shown proposal widens to their roots. */
    chosenRoots: ChosenRoot[];
    canChooseRoots: boolean;
    choosingRoots: boolean;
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
    private reading: RequestReading | null = null;

    readonly state = signal<AssistantState>({
        text: '',
        status: 'idle',
        message: '',
        proposal: null,
        literalProposal: null,
        chosenRoots: [],
        canChooseRoots: false,
        choosingRoots: false,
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
    readonly rootExamples = [
        'ابحث عن كلمات من جذر «رحم»',
        'اجمع ٢ كلمات بعد «صبر» ومشتقاتها',
        'أريد أحد الجذرين «علم» أو «عمل»',
    ];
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
        this.patch({ text, proposal: null, choosingRoots: false, status: 'ready', message: '' });
    }

    async askAssistant(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        const { text, status } = this.state();
        if (!this.planner || !text.trim() || text.length > 640 || status === 'thinking') return;
        const current = ++this.generation;
        this.patch({ status: 'thinking', proposal: null, choosingRoots: false, message: 'جار فهم الطلب…' });
        try {
            const reading = (this.reading = readRequest(toLatin(text)));
            if (reading.unclear) {
                this.patch({
                    status: 'clarify',
                    message: 'لم يتضح أي كلمة تريد جذرها. جرّب مثلاً: ابحث عن كلمات من جذر «رحم».',
                });
                return;
            }
            const proposal: Awaited<ReturnType<QuranPlanner['propose']>> = reading.simple
                ? (simpleProposal(reading) as PlannerSuggestion)
                : await this.planner.propose(reading.text);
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
            const choice = await this.chooseRoots(proposal, reading);
            if (!this.isCurrent(current)) return;
            const problem = this.rootProblem(choice);
            if (problem) {
                this.patch({ status: 'clarify', message: problem });
                return;
            }
            this.patch({
                status: 'suggestion',
                proposal: choice && choice !== 'unavailable' ? choice.proposal : proposal,
                literalProposal: proposal,
                chosenRoots: choice && choice !== 'unavailable' ? choice.chosen : [],
                canChooseRoots: canChooseRoots(proposal),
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

    /** Switch the shown proposal between the words as typed and all the words of their roots. */
    async toggleRoots(): Promise<void> {
        const { literalProposal, chosenRoots, choosingRoots } = this.state();
        if (!literalProposal || !this.reading || choosingRoots) return;
        if (chosenRoots.length) {
            this.patch({ proposal: literalProposal, chosenRoots: [], message: 'أصبح البحث عن النص كما كتبته.' });
            return;
        }
        const current = this.generation;
        this.patch({ choosingRoots: true });
        const choice = await this.chooseRoots(literalProposal, askForRoots(this.reading, literalProposal) as RequestReading);
        if (!this.isCurrent(current)) return;
        const problem = this.rootProblem(choice);
        this.patch({
            choosingRoots: false,
            ...(problem || !choice || choice === 'unavailable'
                ? { message: problem || 'لم أجد جذراً لهذه الكلمات.' }
                : { proposal: choice.proposal, chosenRoots: choice.chosen, message: 'أصبح البحث يشمل كل كلمات الجذر.' }),
        });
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

    /** Words that need their roots; null leaves the proposal as typed. */
    private async chooseRoots(
        proposal: PlannerSuggestion,
        reading: RequestReading,
    ): Promise<RootChoice | 'unavailable' | null> {
        try {
            const index = await QuranRoots.loadIndex(async (url: string) => {
                const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
                if (!response.ok) throw new Error('Root index is unavailable');
                return response.json();
            });
            const choice = (await chooseRoots(proposal, reading, {
                index,
                model: () => QuranRoots.loadModel(releaseVersion),
            })) as RootChoice | null;
            return choice && !QuranQueryBuilder.compile(choice.proposal.blocks).error ? choice : null;
        } catch {
            // The suggestion still works as typed unless the user asked for roots.
            return reading.roots.includes(true) ? 'unavailable' : null;
        }
    }

    private rootProblem(choice: RootChoice | 'unavailable' | null): string {
        if (choice === 'unavailable') return 'تعذر تحميل فهرس الجذور. تحقق من الاتصال ثم أعد المحاولة.';
        if (choice?.missing.length) return 'لم أجد جذراً للكلمة «' + choice.missing[0] + '».';
        if (choice?.unsupported)
            return 'لا يمكن البحث بالجذر في أجزاء الحروف أو بدايات الكلمات ونهاياتها. اطلب الجذر مع كلمة كاملة.';
        return '';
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
