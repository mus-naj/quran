import {
    ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { toLatin } from '../core/numerals.mjs';
// The builder's parts plus root words; see QuranSearchBlocks.
import { QuranSearchBlocks as QuranQueryBuilder } from '../core/quran-engine.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { hasRelated } from '../core/related-words.mjs';
import { releaseVersion } from '../core/release';
import { questionsPageShown } from '../core/site-pages.mjs';
import { absentTexts, describeSearch, planRequest, suggest } from './assistant-phrases.mjs';
import { askForRoots, canChooseRoots, chooseGroup, chooseRoots, readRequest, simpleProposal } from './assistant-roots.mjs';
import {
    type PlannerManifest,
    type PlannerSuggestion,
    type QuranPlanner,
    QuranPlannerService,
} from './quran-planner.service';

type RequestStatus = 'ready' | 'thinking' | 'clarify';

/** The downloaded model, which is only needed for wordings outside the supported phrases. */
type ModelStatus = 'idle' | 'checking' | 'unavailable' | 'error' | 'loading' | 'on';

interface Completion {
    kind: 'phrase' | 'text' | 'surah' | 'next' | 'condition';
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

/** The words searched for beside a typed word; groups are the meanings to choose from. */
interface RelatedChoice {
    text: string;
    group: string;
    words: string[];
    groups: string[];
}

interface RootChoice {
    proposal: PlannerSuggestion;
    chosen: ChosenRoot[];
    missing: string[];
    unsupported: boolean;
    repeated: [string, string] | null;
    absentForm: string | null;
    related: RelatedChoice[];
    unrelated: string | null;
}

type RequestReading = ReturnType<typeof readRequest>;

interface AssistantState {
    text: string;
    status: RequestStatus;
    message: string;
    model: ModelStatus;
    modelMessage: string;
    /** What was searched for last, until the request changes. */
    proposal: PlannerSuggestion | null;
    /** The same proposal with every word as typed. */
    literalProposal: PlannerSuggestion | null;
    /** The words that the shown proposal widens to their roots. */
    chosenRoots: ChosenRoot[];
    canChooseRoots: boolean;
    related: RelatedChoice[];
    /** The searched word, when it has related words to search for instead. */
    relatedWord: string;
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
    /** Searches for the parts of a request at once; false when they cannot be used. */
    readonly searchProposal = input.required<(proposal: PlannerSuggestion, request: string) => boolean>();
    /** The request of the search that is open, such as one from a saved link. */
    readonly openRequest = input('');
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
        related: [],
        relatedWord: '',
        choosingRoots: false,
        consent: false,
        info: null,
        percent: null,
        megabytes: 0,
    });
    readonly examples = [
        'رحمة',
        'ابحث عن كلمة «رحمة» كاملة تتبعها «من»',
        'ابحث عن كلمات من جذر «رحم»',
        'ابحث عن كلمات متقاربة مع «الماء»',
        'اجمع ٣ كلمات بعد «ولكن»',
    ];
    readonly moreExamples = signal<string[]>([]);
    readonly rootExamples = [
        'اجمع ٢ كلمات بعد «صبر» ومشتقاتها',
        'أريد أحد الجذرين «علم» أو «عمل»',
        'ابحث عن آية تجمع جذور «مغفرة» و«رحمة»',
    ];

    readonly completions = signal<Completion[]>([]);
    /** The completion chosen with the arrow keys; -1 for none. */
    readonly activeCompletion = signal(-1);
    private readonly modelOn = computed(() => this.state().model === 'on');
    private readonly text = computed(() => this.state().text);
    readonly check = computed<RequestCheck>(() => {
        const text = this.text();
        const result = (state: RequestCheck['state'], message: string, absent = '') => ({ state, message, absent });
        if (!text.trim()) return result('empty', 'اكتب كلمة أو عبارة ثم اضغط «ابحث»، أو اختر من الاقتراحات.');
        const plan = planRequest(text);
        if (plan?.proposal) {
            // The preview of «آية تجمع جذور كلمتين أو أكثر» names its roots already.
            const roots = plan.proposal.blocks.some((block: { type: string }) => block.type === 'allRoots')
                ? []
                : plan.reading.quotes.filter((_: string, at: number) => plan.reading.roots[at]);
            return result(
                'supported',
                'سأبحث عن: ' + describeSearch(plan.proposal) + (roots.length ? '، مع كل كلمات جذر «' + roots.join('» و«') + '»' : ''),
                absentTexts(plan)[0] ?? '',
            );
        }
        if (plan) return result('incomplete', plan.problem);
        return this.modelOn()
            ? result('free', 'صياغة حرة: سيحاول النموذج فهمها، فراجع ما بحث عنه. للصيغ المضمونة اختر من الاقتراحات.')
            : result('unsupported', 'هذه الصياغة غير مكتملة أو غير مدعومة. اختر من الاقتراحات.');
    });

    constructor() {
        effect(() => {
            const request = this.openRequest();
            untracked(() => {
                if (request !== this.state().text) this.changeText(request);
            });
        });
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
            this.moreExamples.set(examples);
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

    typeText(text: string): void {
        this.changeText(text);
        this.complete();
    }

    closeCompletions(): void {
        this.showCompletions([]);
    }

    choose(completion: Completion): void {
        this.setRequest(completion.text, completion.caret);
        // Go on with the next text that is missing, or with «تتبعها».
        this.complete();
    }

    searchExample(text: string): void {
        this.changeText(text);
        void this.search();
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
        const list = document.getElementById('assistant-completions');
        if (list) list.scrollTop = 0;
    }

    private setRequest(text: string, caret: number): void {
        this.changeText(text);
        const element = this.request()?.nativeElement;
        if (!element) return;
        element.value = text;
        element.focus();
        element.setSelectionRange(caret, caret);
    }

    submit(event: SubmitEvent): void {
        event.preventDefault();
        void this.search();
    }

    private async search(): Promise<void> {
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
                    : 'لم أفهم هذه الصياغة. اكتب كلمة وردت في القرآن ثم اختر من الاقتراحات.'
                        + (questionsPageShown ? ' وللأسئلة عن المعاني استخدم صفحة الأسئلة.' : ''),
            });
            return;
        }
        this.closeCompletions();
        const current = ++this.generation;
        this.patch({ status: 'thinking', proposal: null, choosingRoots: false, message: 'جار البحث…' });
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
            // Only words that need their root wait for the root index.
            const needsRoots = !plan?.proposal || reading.roots.includes(true) || absentTexts(plan).length > 0 ||
                proposal.blocks.some((block) => block.type === 'related');
            const choice = needsRoots ? await this.chooseRoots(proposal, reading) : null;
            if (!this.isCurrent(current)) return;
            const problem = this.rootProblem(choice);
            if (problem) {
                this.patch({ status: 'clarify', message: problem });
                return;
            }
            const found = choice && choice !== 'unavailable' ? choice : { proposal, chosen: [], related: [] };
            this.patch({
                literalProposal: proposal,
                canChooseRoots: canChooseRoots(proposal),
                related: found.related,
                relatedWord: this.relatedWordOf(proposal),
            });
            this.show(found.proposal, found.chosen);
        } catch {
            if (!this.isCurrent(current)) return;
            this.disposeWorker();
            this.patch({
                status: 'clarify',
                model: this.state().info ? 'idle' : this.state().model,
                modelMessage: '',
                message: 'تعذر إكمال الطلب. اختر من الاقتراحات أو ابنِ البحث يدوياً من الأسفل.',
            });
        }
    }

    /** Search again, switching between the words as typed and all the words of their roots. */
    async toggleRoots(): Promise<void> {
        const { literalProposal, chosenRoots, choosingRoots } = this.state();
        if (!literalProposal || !this.reading || choosingRoots) return;
        if (chosenRoots.length) {
            this.show(literalProposal, []);
            return;
        }
        const current = this.generation;
        this.patch({ choosingRoots: true });
        const choice = await this.chooseRoots(literalProposal, askForRoots(this.reading, literalProposal) as RequestReading);
        if (!this.isCurrent(current)) return;
        const problem = this.rootProblem(choice);
        this.patch({ choosingRoots: false });
        if (problem || !choice || choice === 'unavailable') this.patch({ message: problem || 'لم أجد جذراً لهذه الكلمات.' });
        else this.show(choice.proposal, choice.chosen);
    }

    /** Search again with the words of another meaning of the typed word. */
    async pickGroup(at: number, group: string): Promise<void> {
        const { proposal } = this.state();
        if (!proposal) return;
        const current = this.generation;
        const index = await this.loadRootIndex();
        if (!this.isCurrent(current)) return;
        const found = chooseGroup(proposal, at, group, index) as { proposal: PlannerSuggestion; choice: RelatedChoice };
        this.patch({ related: this.state().related.map((choice, other) => (other === at ? found.choice : choice)) });
        this.show(found.proposal, this.state().chosenRoots);
    }

    searchRelated(word: string): void {
        this.searchExample('ابحث عن كلمات متقاربة مع «' + word + '»');
    }

    /** The word of a search for one word alone, when it has related words. */
    private relatedWordOf({ blocks }: PlannerSuggestion): string {
        const [block] = blocks as { type: string; value?: string }[];
        const word = blocks.length === 1 && block.type === 'text' ? (block.value ?? '').trim() : '';
        return /^\S+$/.test(word) && hasRelated(word) ? word : '';
    }

    private show(proposal: PlannerSuggestion, chosenRoots: ChosenRoot[]): void {
        if (!this.searchProposal()(structuredClone(proposal), this.state().text)) {
            this.patch({ status: 'clarify', proposal: null, message: 'تعذر تنفيذ هذا البحث. جرّب صياغة أبسط.' });
            return;
        }
        this.patch({ status: 'ready', proposal, chosenRoots, message: '' });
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
            if (choice?.missing.length || choice?.repeated || choice?.absentForm || choice?.unrelated) return choice;
            return choice && !QuranQueryBuilder.compile(choice.proposal.blocks).error ? choice : null;
        } catch {
            // The suggestion still works as typed unless the user asked for roots.
            return reading.roots.includes(true) || proposal.blocks.some((block) => block.type === 'related') ? 'unavailable' : null;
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
        if (choice?.unrelated)
            return 'لا توجد لدي كلمات متقاربة مع «' + choice.unrelated + '». جرّب كلمة أقرب إلى لفظ القرآن، أو ابحث بجذرها.';
        if (choice?.absentForm) return 'لم أجد الصيغة «' + choice.absentForm + '» بين كلمات هذا الجذر. اختر من الاقتراحات.';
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
