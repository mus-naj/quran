import {
    ChangeDetectionStrategy, Component, computed, DestroyRef, type ElementRef, inject, input, signal, viewChild,
} from '@angular/core';
import { toLatin } from '../core/numerals.mjs';
// The builder's parts plus root words; see QuranSearchBlocks.
import { QuranSearchBlocks as QuranQueryBuilder } from '../core/quran-engine.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { releaseVersion } from '../core/release';
import { absentTexts, conditionsFor, planRequest, suggest } from './assistant-phrases.mjs';
import { askForRoots, canChooseRoots, chooseRoots, readRequest, simpleProposal } from './assistant-roots.mjs';
import {
    type PlannerManifest,
    type PlannerSuggestion,
    type QuranPlanner,
    QuranPlannerService,
} from './quran-planner.service';

type RequestStatus = 'ready' | 'thinking' | 'suggestion' | 'clarify';

/** The downloaded model, which is only needed for wordings outside the supported phrases. */
type ModelStatus = 'idle' | 'checking' | 'unavailable' | 'error' | 'loading' | 'on';

interface Completion {
    kind: 'phrase' | 'text' | 'surah';
    label: string;
    hint: string;
    text: string;
    caret: number;
}

/** What the request means as it stands, shown while typing. */
interface RequestCheck {
    state: 'empty' | 'supported' | 'incomplete' | 'free' | 'unsupported';
    message: string;
    absent: string;
}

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
    repeated: [string, string] | null;
}

type RequestReading = ReturnType<typeof readRequest>;

interface AssistantState {
    text: string;
    status: RequestStatus;
    message: string;
    model: ModelStatus;
    modelMessage: string;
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
    // Discard late responses to superseded requests, and those of cancelled downloads.
    private generation = 0;
    private modelGeneration = 0;
    private rootIndex: unknown = null;
    private readonly request = viewChild<ElementRef<HTMLTextAreaElement>>('request');
    private reading: RequestReading | null = null;

    readonly state = signal<AssistantState>({
        text: '',
        status: 'ready',
        message: '',
        model: 'idle',
        modelMessage: '',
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
        'ابحث عن آية تجمع جذور «مغفرة» و«رحمة»',
    ];
    readonly preview = QuranQueryBuilder.preview;

    readonly completions = signal<Completion[]>([]);
    /** The completion chosen with the arrow keys; -1 for none. */
    readonly activeCompletion = signal(-1);
    readonly conditions = computed<{ label: string; text: string }[]>(() => conditionsFor(this.state().text));
    private readonly modelOn = computed(() => this.state().model === 'on');
    private readonly text = computed(() => this.state().text);
    readonly check = computed<RequestCheck>(() => {
        const text = this.text();
        const result = (state: RequestCheck['state'], message: string, absent = '') => ({ state, message, absent });
        if (!text.trim()) return result('empty', 'اكتب كلمة أو بداية طلبك، ثم اختر من الاقتراحات.');
        const plan = planRequest(text);
        if (plan?.proposal) {
            const parts = plan.proposal.blocks.map((block: unknown) => QuranQueryBuilder.preview(block)).join('، ثم ');
            // The preview of «آية تجمع جذور كلمتين أو أكثر» names its roots already.
            const roots = plan.proposal.blocks.some((block: { type: string }) => block.type === 'allRoots')
                ? []
                : plan.reading.quotes.filter((_: string, at: number) => plan.reading.roots[at]);
            return result(
                'supported',
                'طلب مدعوم: ' + parts + (roots.length ? '، مع كل كلمات جذر «' + roots.join('» و«') + '»' : ''),
                absentTexts(plan)[0] ?? '',
            );
        }
        if (plan) return result('incomplete', plan.problem);
        return this.modelOn()
            ? result('free', 'صياغة حرة: سيحاول النموذج فهمها، فراجع اقتراحه. للصيغ المضمونة اختر من الاقتراحات.')
            : result('unsupported', 'هذه الصياغة غير مكتملة أو غير مدعومة. اختر من الاقتراحات.');
    });

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.registryAbort?.abort();
            this.disposeWorker();
        });
    }

    async openAssistant(): Promise<void> {
        const state = this.state();
        if (state.info || state.model === 'checking') return;
        const abort = (this.registryAbort = new AbortController());
        this.patch({ model: 'checking', modelMessage: 'جار التحقق من توفر النموذج…' });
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
                model: 'idle',
                modelMessage: '',
                megabytes: Math.ceil((info.bytes + runtimeBytes) / (1024 * 1024)),
            });
        } catch {
            if (this.destroyRef.destroyed) return;
            this.patch({
                model: 'unavailable',
                modelMessage: 'تعذر الوصول إلى النموذج. الصيغ المقترحة تعمل من دونه.',
            });
        } finally {
            if (this.registryAbort === abort) this.registryAbort = null;
        }
    }

    setConsent(consent: boolean): void {
        this.patch({ consent });
    }

    async enableAssistant(): Promise<void> {
        const { info, model, consent } = this.state();
        if (
            !info ||
            (model !== 'idle' && model !== 'error') ||
            (info.channel === 'experimental' && !consent)
        ) return;
        if (typeof Worker !== 'function' || typeof AbortController !== 'function' || typeof WebAssembly === 'undefined') {
            this.patch({
                model: 'error',
                modelMessage: 'هذا المتصفح لا يدعم تشغيل النموذج. الصيغ المقترحة تعمل من دونه.',
            });
            return;
        }
        const abort = (this.workerAbort = new AbortController());
        const current = ++this.modelGeneration;
        this.patch({
            model: 'loading',
            percent: null,
            modelMessage: 'جار تحميل المساعد إلى جهازك…',
        });
        try {
            const planner = await this.service.load(info, {
                signal: abort.signal,
                onProgress: (event) => {
                    if (!this.isCurrentModel(current)) return;
                    this.patch({
                        percent: event.percent,
                        modelMessage: event.stage === 'verify'
                            ? 'جار تحميل ملفات النموذج والتحقق منها…'
                            : 'جار تجهيز المساعد…',
                    });
                },
            });
            if (!this.isCurrentModel(current)) {
                planner.dispose();
                return;
            }
            this.planner = planner;
            this.patch({ model: 'on', percent: null, modelMessage: 'المساعد جاهز على جهازك.' });
        } catch {
            if (!this.isCurrentModel(current)) return;
            this.disposeWorker();
            this.patch({
                model: 'error',
                percent: null,
                modelMessage: 'تعذر تشغيل النموذج على هذا الجهاز. الصيغ المقترحة تعمل من دونه.',
            });
        }
    }

    cancelAssistant(): void {
        const thinking = this.state().status === 'thinking';
        this.disposeWorker();
        if (thinking) this.generation++;
        this.patch({
            model: 'idle',
            percent: null,
            modelMessage: 'أُوقف النموذج. الصيغ المقترحة تعمل من دونه، ويمكنك تشغيله مجدداً.',
            ...(thinking ? { status: 'ready' as const, message: '' } : {}),
        });
    }

    changeText(text: string): void {
        this.generation++;
        this.closeCompletions();
        this.patch({ text, proposal: null, choosingRoots: false, status: 'ready', message: '' });
    }

    /** Show completions for the text at the cursor. */
    complete(): void {
        const element = this.request()?.nativeElement;
        if (!element) return;
        const caret = element.selectionStart;
        const { items, needsRoots } = suggest(element.value, caret, { index: this.rootIndex, free: this.modelOn() }) as {
            items: Completion[];
            needsRoots: boolean;
        };
        this.showCompletions(items);
        if (!needsRoots) return;
        this.loadRootIndex().then(
            (index: unknown) => {
                this.rootIndex = index;
                // The list may have been closed, or a completion chosen, in the meantime.
                if (this.destroyRef.destroyed || document.activeElement !== element || this.activeCompletion() >= 0) return;
                if (element.selectionStart === caret && element.value === this.text() && this.completions() === items)
                    this.complete();
            },
            () => { /* Phrases without roots are still offered. */ },
        );
    }

    /** Open the list on focus or a click, unless the request is complete. */
    completeIfNeeded(): void {
        if (this.check().state !== 'supported') this.complete();
    }

    typeText(text: string): void {
        this.changeText(text);
        const caret = this.request()?.nativeElement.selectionStart ?? text.length;
        // A complete request needs no list, unless a space shows that it goes on.
        if (caret === text.length && !/\s$/.test(text) && this.check().state === 'supported') this.closeCompletions();
        else this.complete();
    }

    closeCompletions(): void {
        this.showCompletions([]);
    }

    choose(completion: Completion): void {
        this.setRequest(completion.text, completion.caret);
        this.closeCompletions();
        // Go on with the next text that is missing.
        this.completeIfNeeded();
    }

    addCondition(text: string): void {
        this.setRequest(text, text.length);
        this.closeCompletions();
    }

    onKey(event: KeyboardEvent): void {
        if (event.isComposing) return;
        const items = this.completions();
        const active = this.activeCompletion();
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!items.length) {
                if (event.key !== 'ArrowDown' || !event.altKey) return;
                event.preventDefault();
                this.complete();
                return;
            }
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            const next = active < 0 && step < 0 ? items.length - 1 : (active + step + items.length) % items.length;
            this.activeCompletion.set(next);
            document.getElementById('assistant-completion-' + next)?.scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Escape' && items.length) {
            event.preventDefault();
            this.closeCompletions();
        } else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && items[active]) {
            event.preventDefault();
            this.choose(items[active]);
        } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            this.request()?.nativeElement.form?.requestSubmit();
        }
    }

    private showCompletions(items: Completion[]): void {
        this.completions.set(items);
        this.activeCompletion.set(-1);
    }

    private setRequest(text: string, caret: number): void {
        this.changeText(text);
        const element = this.request()?.nativeElement;
        if (!element) return;
        element.value = text;
        element.focus();
        element.setSelectionRange(caret, caret);
    }

    async askAssistant(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        const { text, status } = this.state();
        if (!text.trim() || text.length > 640 || status === 'thinking') return;
        const plan = planRequest(text);
        const { state, message } = this.check();
        if (!plan?.proposal && !(state === 'free' && this.planner)) {
            this.request()?.nativeElement.focus();
            this.complete();
            this.patch({
                status: 'clarify',
                proposal: null,
                message: plan ? message : this.completions().length
                    ? 'لم أفهم هذه الصياغة. اختر أقرب صيغة من الاقتراحات.'
                    : 'لم أفهم هذه الصياغة. اكتب كلمة وردت في القرآن ثم اختر من الاقتراحات. وللأسئلة عن المعاني استخدم صفحة الأسئلة.',
            });
            return;
        }
        this.closeCompletions();
        const current = ++this.generation;
        this.patch({ status: 'thinking', proposal: null, choosingRoots: false, message: 'جار فهم الطلب…' });
        try {
            const reading = (this.reading = (plan?.reading ?? readRequest(toLatin(text))) as RequestReading);
            if (reading.unclear) {
                this.patch({
                    status: 'clarify',
                    message: 'لم يتضح أي كلمة تريد جذرها. جرّب مثلاً: ابحث عن كلمات من جذر «رحم».',
                });
                return;
            }
            // A supported phrase has one fixed plan; only other wordings go to the model.
            const proposal: Awaited<ReturnType<QuranPlanner['propose']>> = plan?.proposal
                ? (plan.proposal as PlannerSuggestion)
                : reading.simple
                  ? (simpleProposal(reading) as PlannerSuggestion)
                  : await this.planner!.propose(reading.text);
            if (!this.isCurrent(current)) return;
            if (
                proposal.status !== 'suggestion' ||
                !Array.isArray(proposal.blocks) ||
                // The parts of a supported phrase are right; some still wait for their roots.
                (!plan?.proposal && QuranQueryBuilder.compile(proposal.blocks).error)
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
                status: 'clarify',
                model: this.state().info ? 'idle' : this.state().model,
                modelMessage: '',
                message: 'تعذر إكمال الطلب. اختر من الاقتراحات أو أكمل بالأجزاء اليدوية.',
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
            const index = await this.loadRootIndex();
            const choice = (await chooseRoots(proposal, reading, {
                index,
                model: () => QuranRoots.loadModel(releaseVersion),
            })) as RootChoice | null;
            if (choice?.missing.length || choice?.repeated) return choice;
            return choice && !QuranQueryBuilder.compile(choice.proposal.blocks).error ? choice : null;
        } catch {
            // The suggestion still works as typed unless the user asked for roots.
            return reading.roots.includes(true) ? 'unavailable' : null;
        }
    }

    private loadRootIndex() {
        return QuranRoots.loadIndex(async (url: string) => {
            const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
            if (!response.ok) throw new Error('Root index is unavailable');
            return response.json();
        });
    }

    private rootProblem(choice: RootChoice | 'unavailable' | null): string {
        if (choice === 'unavailable') return 'تعذر تحميل فهرس الجذور. تحقق من الاتصال ثم أعد المحاولة.';
        if (choice?.missing.length) return 'لم أجد جذراً للكلمة «' + choice.missing[0] + '».';
        if (choice?.repeated)
            return '«' + choice.repeated[0] + '» و«' + choice.repeated[1] + '» من الجذر نفسه. اكتب كلمة من جذر آخر.';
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

    private isCurrentModel(generation: number): boolean {
        return !this.destroyRef.destroyed && generation === this.modelGeneration;
    }

    private disposeWorker(): void {
        this.modelGeneration++;
        this.workerAbort?.abort();
        this.workerAbort = null;
        this.planner?.dispose();
        this.planner = null;
    }
}
