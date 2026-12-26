import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, inject, Input, OnChanges, OnInit, Output, SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { releaseVersion } from '../core/release';
import { VerseRow } from './statistics-data';
import {
    filteredVerses, listedTopics, noTopicFilter, readTopicFilter, SurahTopic, SurahTopics, surahTopics, TopicCatalog, TopicFilter,
} from './surah-topics';

export interface TopicExport {
    kind: 'topics' | 'topic-ayat';
    header: string[];
    rows: (string | number)[][];
}

let catalogRequest: Promise<TopicCatalog> | null = null;

function loadCatalog(): Promise<TopicCatalog> {
    catalogRequest ??= fetch('data/quran-topics.json?v=' + encodeURIComponent(releaseVersion)).then((response) => {
        if (!response.ok) throw new Error('The topics of the ayat are unavailable');
        return response.json() as Promise<TopicCatalog>;
    }).catch((error) => {
        catalogRequest = null;
        throw error;
    });
    return catalogRequest;
}

async function loadTafsir(surah: number): Promise<string[]> {
    const response = await fetch(`data/tafsir-muyassar/${surah}.json?v=${encodeURIComponent(releaseVersion)}`);
    if (!response.ok) throw new Error('The tafsir is unavailable');
    return response.json() as Promise<string[]>;
}

@Component({
    selector: 'app-surah-topics',
    standalone: true,
    imports: [FormsModule],
    templateUrl: './surah-topics.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SurahTopicsComponent implements OnInit, OnChanges {
    private readonly cdr = inject(ChangeDetectorRef);

    @Input({required: true}) surahId!: number;
    @Input({required: true}) surahTitle!: string;
    @Input({required: true}) verses!: VerseRow[];
    @Input() savedFilter: unknown;
    @Output() readonly filterChange = new EventEmitter<Partial<TopicFilter> | undefined>();
    @Output() readonly exportRows = new EventEmitter<TopicExport>();

    catalog: TopicCatalog | null = null;
    failed = false;
    surah: SurahTopics = {topics: [], chapters: [], byVerse: new Map()};
    filter: TopicFilter = {...noTopicFilter};
    topics: SurahTopic[] = [];
    selected: SurahTopic[] = [];
    ayat: VerseRow[] = [];
    tafsir: string[] | null = null;
    tafsirFailed = false;
    mostAyat = 1;
    topicLimit = 12;
    ayahLimit = 10;

    ngOnInit(): void {
        void this.load();
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes['surahId']) {
            this.topicLimit = 12;
            this.ayahLimit = 10;
            this.tafsir = null;
            this.tafsirFailed = false;
        }
        this.readSurah();
    }

    async load(): Promise<void> {
        this.failed = false;
        try {
            this.catalog = await loadCatalog();
            this.readSurah();
        } catch {
            this.failed = true;
        }
        this.cdr.markForCheck();
    }

    /** The tafsir of a surah is only fetched once the reader opens the reference of an ayah. */
    async openTafsir(): Promise<void> {
        if (this.tafsir) return;
        const surah = this.surahId;
        this.tafsirFailed = false;
        try {
            const tafsir = await loadTafsir(surah);
            if (surah === this.surahId) this.tafsir = tafsir;
        } catch {
            if (surah === this.surahId) this.tafsirFailed = true;
        }
        this.cdr.markForCheck();
    }

    toggle(topic: SurahTopic): void {
        const topics = this.isSelected(topic)
            ? this.filter.topics.filter((id) => id !== topic.id)
            : [...this.filter.topics, topic.id];
        // A topic of another chapter can be chosen from the list of an ayah.
        const chapter = this.filter.chapter === topic.chapter ? this.filter.chapter : null;
        this.change({topics, chapter});
    }

    changeChapter(chapter: number | null): void {
        const kept = this.selected.filter((topic) => !chapter || topic.chapter === chapter).map(({id}) => id);
        this.change({chapter, topics: kept});
    }

    change(change: Partial<TopicFilter>): void {
        this.filter = {...this.filter, ...change};
        this.topicLimit = 12;
        this.ayahLimit = 10;
        this.update();
        const {chapter, topics, all, search} = this.filter;
        const saved = {
            ...(chapter ? {chapter} : {}), ...(topics.length ? {topics} : {}), ...(all ? {all} : {}), ...(search ? {search} : {}),
        };
        this.filterChange.emit(Object.keys(saved).length ? saved : undefined);
    }

    clear(): void {
        this.change({...noTopicFilter, all: this.filter.all});
    }

    isSelected(topic: SurahTopic): boolean {
        return this.filter.topics.includes(topic.id);
    }

    topicsOf(verse: VerseRow): SurahTopic[] {
        return this.surah.byVerse.get(verse.verse_id) ?? [];
    }

    verseLink(verse: VerseRow): string {
        return `#!/surah?id=${verse.sura_id}#ayah-${verse.verse_id}`;
    }

    chapterTitle(id: number): string {
        return this.surah.chapters.find((chapter) => chapter.id === id)?.title ?? '';
    }

    exportTopics(): void {
        this.exportRows.emit({
            kind: 'topics',
            header: ['الباب', 'الموضوع', 'عدد الآيات', 'أرقام الآيات'],
            rows: this.topics.map((topic) =>
                [this.chapterTitle(topic.chapter), topic.title, topic.verseIds.length, topic.verseIds.join('، ')]),
        });
    }

    exportAyat(): void {
        this.exportRows.emit({
            kind: 'topic-ayat',
            header: ['رقم الآية', 'نص الآية', 'المواضيع'],
            rows: this.ayat.map((verse) =>
                [verse.verse_id, verse.text.trim(), this.topicsOf(verse).map(({title}) => title).join(' | ')]),
        });
    }

    private readSurah(): void {
        if (!this.catalog) return;
        this.surah = surahTopics(this.catalog, this.surahId);
        this.filter = readTopicFilter(this.savedFilter, this.surah);
        this.update();
    }

    private update(): void {
        this.topics = listedTopics(this.surah, this.filter);
        this.mostAyat = Math.max(1, ...this.topics.map((topic) => topic.verseIds.length));
        this.selected = this.surah.topics.filter((topic) => this.isSelected(topic));
        this.ayat = filteredVerses(this.verses, this.surah, this.filter);
    }
}
