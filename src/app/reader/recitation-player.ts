import { DOCUMENT } from '@angular/common';
import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { ayatOfPage, PAGE_COUNT } from '../core/mushaf.mjs';
import { all_suwar } from '../core/quran-engine.mjs';
import { audioUrl, neighbour, readRecitation, RECITERS, saveRecitation, tracksOf } from './recitation.mjs';

export interface RecitedAyah {
    ID: number;
    sura_id: number;
    verse_id: number;
    text: string;
}

export interface Track {
    ayah: RecitedAyah;
    audioId: number;
    /** The basmala said before the first ayah of a surah. */
    basmala: boolean;
}

/** What is being recited: a surah, the ayat that the visitor chose, or a page, after which comes the next page. */
export interface Passage {
    name: 'السورة' | 'الصفحة' | 'الآيات المحددة';
    ayat: RecitedAyah[];
    page?: number;
}

const MEDIA_ACTIONS: MediaSessionAction[] = ['play', 'pause', 'previoustrack', 'nexttrack', 'stop'];

/** Plays one file for each ayah. Nothing is asked of the audio host before the visitor presses «استمع». */
@Injectable()
export class RecitationPlayer implements OnDestroy {
    private readonly view = inject(DOCUMENT).defaultView!;
    private readonly storage = () => this.view.localStorage;

    readonly settings = signal<{ reciter: string; repeat: string }>(readRecitation(this.storage));
    readonly passage = signal<Passage | undefined>(undefined);
    private readonly tracks = signal<Track[]>([]);
    private readonly index = signal(0);
    readonly current = computed<Track | undefined>(() => this.tracks()[this.index()]);
    readonly playing = signal(false);
    readonly waiting = signal(false);
    readonly failed = signal(false);
    readonly hasPrevious = computed(() => neighbour(this.tracks(), this.index(), -1) >= 0);
    readonly hasNext = computed(() => neighbour(this.tracks(), this.index(), 1) >= 0 || !!this.nextPage());
    readonly title = computed(() => {
        const track = this.current();
        if (!track) return '';
        const surah = all_suwar[track.ayah.sura_id - 1].title;
        return track.basmala ? surah + '، البسملة' : surah + ' ' + track.ayah.verse_id;
    });

    // One element plays everything: phones let only the element that a press started go on by itself.
    private audio?: HTMLAudioElement;
    private ahead?: HTMLAudioElement;
    private heard = 0;

    ngOnDestroy(): void {
        this.stop();
    }

    play(passage: Passage, from: RecitedAyah = passage.ayat[0]): void {
        this.open(passage);
        this.load(this.tracks().findIndex((track) => track.ayah.ID === from.ID));
    }

    toggle(): void {
        if (this.playing()) this.audio?.pause();
        else if (this.failed()) this.load(this.index());
        else this.start();
    }

    skip(step: 1 | -1): void {
        const index = neighbour(this.tracks(), this.index(), step);
        if (index >= 0) this.load(index);
        else if (step === 1) this.turnPage();
    }

    stop(): void {
        this.passage.set(undefined);
        this.tracks.set([]);
        this.index.set(0);
        this.playing.set(false);
        this.waiting.set(false);
        this.failed.set(false);
        for (const audio of [this.audio, this.ahead]) {
            if (!audio?.hasAttribute('src')) continue;
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
        }
        this.setMediaActions(false);
    }

    /** A new reciter starts the same ayah again; a paused recitation stays paused. */
    chooseReciter(reciter: string): void {
        const goOn = this.playing() || this.failed();
        this.save({ reciter });
        const track = this.current();
        if (!track) return;
        // Some reciters say the basmala in the file of the first ayah, so the tracks differ.
        this.open(this.passage()!);
        const same = (item: Track) => item.ayah.ID === track.ayah.ID;
        const index = this.tracks().findIndex((item) => same(item) && item.basmala === track.basmala);
        this.load(index < 0 ? this.tracks().findIndex(same) : index, goOn);
    }

    chooseRepeat(repeat: string): void {
        this.save({ repeat });
        this.heard = 0;
    }

    private save(change: Partial<{ reciter: string; repeat: string }>): void {
        this.settings.update((settings) => ({ ...settings, ...change }));
        saveRecitation(this.storage, this.settings());
    }

    private open(passage: Passage): void {
        this.passage.set(passage);
        this.tracks.set(tracksOf(passage.ayat, this.settings().reciter));
    }

    private nextPage(): number | undefined {
        const page = this.passage()?.page;
        return page && page < PAGE_COUNT ? page + 1 : undefined;
    }

    private turnPage(): boolean {
        const page = this.nextPage();
        if (!page) return false;
        this.open({ name: 'الصفحة', page, ayat: ayatOfPage(page) });
        this.load(0);
        return true;
    }

    private load(index: number, start = true): void {
        const audio = (this.audio ??= this.createAudio());
        this.index.set(index);
        this.heard = 0;
        this.failed.set(false);
        audio.src = this.url(this.current()!);
        this.describe();
        if (start) this.start();
        else this.playing.set(false);
    }

    private url(track: Track): string {
        return audioUrl(this.settings().reciter, track.audioId);
    }

    private start(): void {
        this.playing.set(true);
        this.waiting.set(true);
        this.audio!.play().catch((error: DOMException) => {
            // A newer file took the place of this one, or «error» below reports it.
            if (error.name !== 'NotAllowedError') return;
            this.playing.set(false);
            this.waiting.set(false);
        });
    }

    private createAudio(): HTMLAudioElement {
        const audio = new Audio();
        audio.addEventListener('play', () => this.playing.set(true));
        // The end of a file reports a pause too, and the next one is about to start.
        audio.addEventListener('pause', () => {
            if (audio.ended) return;
            this.playing.set(false);
            this.waiting.set(false);
        });
        audio.addEventListener('waiting', () => this.waiting.set(true));
        audio.addEventListener('playing', () => {
            this.waiting.set(false);
            this.fetchNext();
        });
        audio.addEventListener('ended', () => this.onEnded());
        audio.addEventListener('error', () => {
            if (!this.current()) return;
            this.playing.set(false);
            this.waiting.set(false);
            this.failed.set(true);
        });
        return audio;
    }

    private onEnded(): void {
        if (!this.current()) return;
        const { repeat } = this.settings();
        this.heard++;
        if (!this.current()!.basmala && this.heard < Number(repeat)) return this.start();
        if (this.index() + 1 < this.tracks().length) return this.load(this.index() + 1);
        if (repeat === 'all') return this.load(0);
        if (this.turnPage()) return;
        this.stop();
    }

    /** Ask for the next file while this one plays, so that no silence comes between two ayat. */
    private fetchNext(): void {
        const next = this.tracks()[this.index() + 1];
        if (!next) return;
        this.ahead ??= new Audio();
        this.ahead.preload = 'auto';
        const url = this.url(next);
        if (this.ahead.src !== url) this.ahead.src = url;
    }

    /** The name and the buttons that the lock screen of a phone and the keys of a headset use. */
    private describe(): void {
        const session = this.view.navigator.mediaSession;
        if (!session) return;
        const reciter = RECITERS.find((item: { id: string }) => item.id === this.settings().reciter)!;
        session.metadata = new MediaMetadata({ title: 'سورة ' + this.title(), artist: reciter.name, album: 'القرآن الكريم' });
        this.setMediaActions(true);
    }

    private setMediaActions(on: boolean): void {
        const session = this.view.navigator.mediaSession;
        if (!session) return;
        if (!on) session.metadata = null;
        const actions: Partial<Record<MediaSessionAction, () => void>> = {
            play: () => this.playing() || this.toggle(),
            pause: () => this.audio?.pause(),
            previoustrack: () => this.skip(-1),
            nexttrack: () => this.skip(1),
            stop: () => this.stop(),
        };
        for (const action of MEDIA_ACTIONS) {
            try {
                session.setActionHandler(action, on ? actions[action]! : null);
            } catch {
                // This browser does not know the action.
            }
        }
    }
}
