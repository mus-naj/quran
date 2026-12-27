import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    inject,
    Injector,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { PageLocation } from '../core/page-location';
import { all_ayat, all_suwar, QuranSearchLink } from '../core/quran-engine.mjs';
import { QuranExtractive, QuranQuestions } from '../core/quran-questions.mjs';
import { QuranRetrieval } from '../core/quran-retrieval.mjs';
import { QuranRoots } from '../core/quran-roots.mjs';
import { releaseVersion } from '../core/release';
import { AiAnswerComponent, AiQuestion, AiSearch } from './ai/ai-answer.component';
import { AiConnectionComponent } from './ai/ai-connection.component';
import { MeaningRanker, RankedAyah } from './ai/meaning-ranker';
import { createQuranTools } from './ai/quran-tools.mjs';
import { AiKeyService } from './ai/ai-key.service';

interface Verse {
    ref: string;
    label: string;
    href: string;
    text: string;
}

interface Answer {
    question: string;
    points: Array<{ text: string; verses: Verse[] }>;
    kind?: 'extractive';
    constraint?: string;
    scope?: string;
}

interface Topic extends Answer {
    id: string;
    filterText: string;
}

interface Clarification {
    clarification: string;
    blockCandidates: boolean;
    constraint?: string;
    scope?: string;
}

type RetrievalStatus = 'idle' | 'loading' | 'searching' | 'ready';
type RefIndex = { search(question: string): string[] };
type Corpus = ReturnType<typeof QuranQuestions.createCorpus>;

const modelPath = 'models/quran-questions-e5-v3/';
const catalogPath = 'data/quran-questions.json';
const pageSize = 6;
const suggestionLimit = 36;

@Component({
    selector: 'quran-questions',
    standalone: true,
    imports: [FormsModule, AiAnswerComponent, AiConnectionComponent],
    providers: [MeaningRanker],
    templateUrl: './questions.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuestionsComponent {
    private readonly location = inject(PageLocation);
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly change = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    private readonly ranker = inject(MeaningRanker);
    private readonly keys = inject(AiKeyService);

    private readonly manifestRequest = new AbortController();
    private catalogRequest?: AbortController;
    private corpus?: Corpus;
    private catalog?: ReturnType<typeof QuranQuestions.createCatalog>;
    private extractive?: ReturnType<typeof QuranExtractive.create>;
    private verseIndex?: RefIndex;
    private tafsirIndex?: Promise<RefIndex | null>;
    private ranking?: AbortController;

    private resultPool: Verse[] = [];
    private lexicalResults: Verse[] = [];
    private semanticResults: Verse[] | null = null;
    private candidateRefs: Set<string> | null = null;

    input = '';
    submitted = '';
    topicFilter = '';
    topics: Topic[] = [];
    examples: Topic[] = [];
    relatedTopics: Topic[] = [];
    results: Verse[] = [];
    answer: Answer | null = null;
    interpretation: Array<{ label: string; value: string }> = [];
    clarification = '';
    error = '';
    ready = false;
    /** The user asked before the catalog arrived; answer as soon as it does. */
    waiting = false;
    /** What the AI answer works on, and the searches it may use. */
    aiQuestion: AiQuestion = { text: '', submitted: false };
    aiSearch: AiSearch | null = null;
    private askAiWhenReady = false;
    reference = false;
    blockCandidates = false;
    candidatesOpen = false;
    canShowMore = false;
    canSwitchResults = false;
    showingSemantic = false;
    resultTitle = '';
    retrieval = {
        available: false,
        status: 'idle' as RetrievalStatus,
        progress: null as number | null,
        message: '',
        megabytes: 0,
    };

    constructor() {
        this.destroyRef.onDestroy(() => {
            this.catalogRequest?.abort();
            this.manifestRequest.abort();
            this.stopRanking();
        });
        this.location.changes
            .pipe(takeUntilDestroyed())
            .subscribe(() => this.readLocation());
        void this.loadCatalog();
        if (typeof Worker !== 'undefined') void this.describeSemantic();
    }

    /** «لم أجد إجابة» would contradict the answer that the visitor's AI service writes above it. */
    get answeredByAi(): boolean {
        return this.aiQuestion.submitted && !!this.keys.connection();
    }

    get visibleTopics(): Topic[] {
        const filter = QuranQuestions.normalize(this.topicFilter);
        return filter
            ? this.topics.filter((topic) => topic.filterText.includes(filter))
            : this.topics;
    }

    get semanticBusy(): boolean {
        return (
            this.retrieval.status === 'loading' ||
            this.retrieval.status === 'searching'
        );
    }

    get canSearchSemantically(): boolean {
        return (
            this.retrieval.available &&
            !this.answer &&
            !this.reference &&
            !this.blockCandidates &&
            /[\u0621-\u063a\u0641-\u064a]/u.test(this.submitted)
        );
    }

    async loadCatalog(): Promise<void> {
        this.catalogRequest?.abort();
        const request = new AbortController();
        this.catalogRequest = request;
        this.ready = false;
        this.error = '';

        try {
            const response = await fetch(
                catalogPath + '?v=' + encodeURIComponent(releaseVersion),
                {
                    signal: request.signal,
                },
            );
            if (!response.ok)
                throw new Error('Question catalog is unavailable');
            const data = await response.json();
            if (request.signal.aborted) return;

            const corpus = (this.corpus ??= QuranQuestions.createCorpus(
                all_ayat,
                all_suwar,
            ));
            const catalog = QuranQuestions.createCatalog(data, corpus);
            this.catalog = catalog;
            this.aiSearch ??= this.createAiSearch(corpus);
            this.extractive = QuranExtractive.create(
                all_ayat,
                all_suwar,
                corpus,
                corpus.findPhrase,
            );
            this.topics = catalog.topics;
            this.examples = this.topics.slice(0, 4);
            this.ready = true;
            if (this.waiting) this.ask(this.askAiWhenReady);
            else this.readLocation();
        } catch {
            if (request.signal.aborted) return;
            this.waiting = false;
            this.error = 'تعذّر تحميل الأسئلة. حاول مرة أخرى.';
        } finally {
            if (!request.signal.aborted) this.change.markForCheck();
        }
    }

    /** @param withAi let the visitor's AI service answer too, when a key is connected. It costs the visitor money. */
    ask(withAi = true): void {
        const question = this.input.trim();
        this.waiting = false;
        if (!question || question.length > 320) return;
        if (!this.ready) {
            if (this.error) void this.loadCatalog();
            this.waiting = true;
            this.askAiWhenReady = withAi;
            return;
        }
        this.showQuestion(question, withAi);
        this.location.write({ q: QuranSearchLink.encode({ question }) });
        afterNextRender(
            () => this.document.getElementById('questions-response')?.focus(),
            {
                injector: this.injector,
            },
        );
    }

    askExample(question: string): void {
        this.input = question;
        // The prepared topics already have an answer. The AI answer stays one press away.
        this.ask(false);
    }

    more(): void {
        this.results = this.resultPool.slice(0, this.results.length + pageSize);
        this.canShowMore = this.resultPool.length > this.results.length;
    }

    switchResults(): void {
        if (!this.semanticResults) return;
        this.showingSemantic = !this.showingSemantic;
        this.resultTitle = this.showingSemantic
            ? 'آيات مقترحة للقراءة'
            : 'آيات توافق كلمات السؤال';
        this.showResults(
            this.showingSemantic ? this.semanticResults : this.lexicalResults,
        );
    }

    cancelSemantic(): void {
        this.stopRanking();
        this.retrieval.message = 'توقّف البحث عن الآيات ذات الصلة.';
    }

    async searchSemantically(): Promise<void> {
        if (!this.canSearchSemantically || this.semanticBusy) return;
        const ranking = (this.ranking = new AbortController());
        const { signal } = ranking;
        this.retrieval.message = '';
        this.retrieval.status = this.ranker.started ? 'searching' : 'loading';
        this.retrieval.progress = null;
        const tafsirIndex = this.loadTafsirIndex();
        try {
            const results = await this.ranker.rank(this.submitted, {
                candidateRefs: this.candidateRefs,
                signal,
                progress: (percent) => {
                    this.retrieval.progress = percent;
                    if (percent === 100) this.retrieval.status = 'searching';
                    this.change.markForCheck();
                },
            });
            const index = await tafsirIndex;
            if (signal.aborted) return;
            this.showSemanticResults(results, index);
        } catch {
            if (signal.aborted) return;
            this.stopRanking();
            this.retrieval.message =
                'تعذّر البحث عن الآيات ذات الصلة. يمكنك المحاولة مجددًا.';
        }
        this.change.markForCheck();
    }

    private createAiSearch(corpus: Corpus): AiSearch {
        return {
            corpus,
            createTools: (onDownload) => createQuranTools({
                ayat: all_ayat,
                suwar: all_suwar,
                corpus,
                loadRoots: () => QuranRoots.loadIndex(async (url: string) => {
                    const response = await fetch(url + '?v=' + encodeURIComponent(releaseVersion));
                    if (!response.ok) throw new Error('Root index is unavailable');
                    return response.json();
                }),
                loadTafsir: () => this.loadTafsirIndex(),
                rankByMeaning: async (query: string, signal?: AbortSignal) => {
                    // The model is a large download, so use it only when it is here already or the visitor asked for it.
                    const wanted = this.retrieval.available && this.keys.connection()?.meaning;
                    if (!this.ranker.loaded && !wanted) return null;
                    try {
                        const rows = await this.ranker.rank(query, { signal, progress: onDownload });
                        return rows.map((row) => row.ref);
                    } catch {
                        return null;
                    }
                },
            }),
        };
    }

    // Optional: without it the page combines the meaning ranking with the verse words only.
    private loadTafsirIndex(): Promise<RefIndex | null> {
        return (this.tafsirIndex ??= this.fetchTafsirIndex());
    }

    private async fetchTafsirIndex(): Promise<RefIndex | null> {
        try {
            const response = await fetch(modelPath + 'tafsir-terms.json', { signal: this.manifestRequest.signal });
            if (!response.ok) throw new Error('Tafsir term index is unavailable');
            return QuranRetrieval.createTermIndex(await response.json(), all_ayat);
        } catch {
            this.tafsirIndex = undefined;
            return null;
        }
    }

    private async describeSemantic(): Promise<void> {
        const signal = this.manifestRequest.signal;
        try {
            const response = await fetch(modelPath + 'manifest.json', { signal });
            if (!response.ok) return;
            const info = await response.json();
            if (
                signal.aborted ||
                info.version !== 1 ||
                info.count !== all_ayat.length ||
                !Number.isFinite(info.totalBytes) ||
                info.totalBytes <= 0
            )
                return;
            this.retrieval.available = true;
            this.retrieval.megabytes = Math.ceil(
                info.totalBytes / (1024 * 1024),
            );
            this.change.markForCheck();
        } catch {
            // The prepared topics, literal lookup and references still work without the model.
        }
    }

    private readLocation(): void {
        if (!this.ready) return;
        const raw = this.location.read()['q'];
        const value: unknown =
            typeof raw === 'string' && raw.length < 4096
                ? QuranSearchLink.parameters({ q: raw }).question
                : '';
        const question =
            typeof value === 'string' && value.length <= 320
                ? value.trim()
                : '';
        if (question === this.submitted) return;
        this.input = question;
        this.showQuestion(question);
        this.change.markForCheck();
    }

    private showQuestion(question: string, withAi = false): void {
        if (!this.corpus || !this.extractive || !this.catalog) return;
        if (this.semanticBusy) this.stopRanking();
        this.submitted = question;
        this.retrieval.message = '';
        this.answer = null;
        this.clarification = '';
        this.blockCandidates = false;
        this.candidatesOpen = false;

        const scope = QuranQuestions.constraints(question);
        const phrases = scope.phrases ?? [];
        const direct = question ? this.corpus.reference(question) : null;
        this.reference = direct !== null;
        // A verse number needs no answer, only its text.
        this.aiQuestion = { text: question, submitted: withAi && !this.reference };
        const malformed = scope.invalid || phrases.length > 1;
        const extracted: Answer | Clarification | null =
            !this.reference && question && !malformed
                ? this.extractive.answer(question)
                : null;

        if (malformed) {
            this.clarification =
                'اكتب عبارة واحدة بين علامتي تنصيص متطابقتين حتى أحدد اللفظ المطلوب.';
            this.blockCandidates = true;
        } else if (extracted && 'clarification' in extracted) {
            this.clarification = extracted.clarification;
            this.blockCandidates = extracted.blockCandidates;
        } else if (!this.reference && question) {
            this.answer = extracted || this.catalog.answer(question, scope);
            if (
                !this.answer &&
                /(?:^|\s)(?:في|من) سور[هة](?:\s|$)/u.test(
                    QuranQuestions.normalize(question),
                )
            ) {
                this.clarification =
                    'لتقييد البحث بسورة، جرّب «أين وردت كلمة “…” في سورة …؟» أو اكتب رقم السورة والآية.';
                this.blockCandidates = true;
            }
        }

        const literal = phrases[0] || extracted?.constraint;
        this.interpretation = [];
        if (literal)
            this.interpretation.push({
                label: 'اللفظ المطلوب',
                value: literal,
            });
        if (scope.evidence?.length)
            this.interpretation.push({
                label: 'الحركات المحددة',
                value: scope.evidence.join('، '),
            });
        if (literal && /[\u064b-\u0652\u0670]/u.test(literal))
            this.interpretation.push({
                label: 'مطابقة الحركات',
                value: 'الحركات المكتوبة في اللفظ',
            });
        if (extracted?.scope)
            this.interpretation.push({
                label: 'السورة',
                value: extracted.scope,
            });

        this.candidateRefs =
            !this.blockCandidates && !this.answer && !this.reference
                ? this.corpus.matchingRefs(scope)
                : null;
        if (this.candidateRefs && !this.candidateRefs.size) {
            this.clarification =
                'لم أجد آية تطابق اللفظ والحركات التي كتبتها. راجع الحركات أو اكتب رقم السورة والآية.';
            this.blockCandidates = true;
        }
        if (question && !this.answer && !this.reference && !this.clarification)
            this.clarification =
                'لم أجد إجابة مباشرة لهذا السؤال. يمكنك تحديد اللفظ بين علامتي تنصيص أو قراءة الآيات المقترحة.';

        const canSuggest =
            question &&
            !this.blockCandidates &&
            !this.answer &&
            !this.reference;
        this.relatedTopics = canSuggest
            ? this.catalog.related(question, scope)
            : [];
        this.lexicalResults = canSuggest
            ? this.corpus.search(question, this.candidateRefs, false)
            : [];
        this.semanticResults = null;
        this.canSwitchResults = false;
        this.showingSemantic = false;
        this.resultTitle = this.reference
            ? 'الآيات المطلوبة'
            : 'آيات توافق كلمات السؤال';
        this.showResults(direct ?? this.lexicalResults);
    }

    private showSemanticResults(
        results: RankedAyah[],
        tafsirIndex: RefIndex | null,
    ): void {
        const corpus = this.corpus;
        if (!corpus) return;
        this.retrieval.status = 'ready';
        this.retrieval.progress = null;
        const allowed = (ref: string) =>
            !!corpus.verse(ref) &&
            (!this.candidateRefs || this.candidateRefs.has(ref));
        const verseIndex = (this.verseIndex ??= QuranRetrieval.createVerseIndex(all_ayat) as RefIndex);
        // A verse found by several rankings rises above one found by a single ranking.
        this.semanticResults = QuranRetrieval.fuse(
            verseIndex.search(this.submitted).filter(allowed),
            [...new Set(results.map((row) => row.ref))].filter(allowed),
            suggestionLimit,
            (tafsirIndex?.search(this.submitted) ?? []).filter(allowed),
        ).map(corpus.verse);
        this.canSwitchResults = true;
        this.showingSemantic = false;
        this.candidatesOpen = true;
        this.switchResults();
    }

    private showResults(results: Verse[]): void {
        this.resultPool = results;
        this.results = results.slice(0, pageSize);
        this.canShowMore = results.length > this.results.length;
    }

    private stopRanking(): void {
        this.ranking?.abort();
        this.retrieval.progress = null;
        this.retrieval.status = 'idle';
    }
}
