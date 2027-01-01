import { all_ayat } from '../src/app/core/quran-engine.mjs';
import { ayatOfPage } from '../src/app/core/mushaf.mjs';
import { audioUrl, neighbour, readRecitation, RECITERS, saveRecitation, tracksOf } from '../src/app/reader/recitation.mjs';

describe('The recitation', function () {
    const surah = (order) => all_ayat.filter((ayah) => ayah.sura_id === order);

    it('asks for the file of an ayah by its number in the whole Quran', function () {
        // The corpus must number the ayat as the audio files do: «آية الكرسي» is 262, the last ayah 6236.
        const id = (order, verse) => surah(order)[verse - 1].ID;
        expect([id(1, 1), id(2, 1), id(2, 255), id(114, 6)]).toEqual([1, 8, 262, 6236]);
        expect(audioUrl('ar.husary', 262)).toBe('https://cdn.islamic.network/quran/audio/128/ar.husary/262.mp3');
        expect(audioUrl('unknown', 1)).toBe(audioUrl(RECITERS[0].id, 1));
    });

    it('says the basmala before every surah but الفاتحة and التوبة', function () {
        const first = (order) => tracksOf(surah(order)).slice(0, 2).map((track) => track.audioId);
        expect(first(1)).toEqual([1, 2]);
        expect(first(9)).toEqual([1236, 1237]);
        expect(first(112)).toEqual([1, 6222]);
        expect(tracksOf(all_ayat).filter((track) => track.basmala).length).toBe(112);
        expect(tracksOf(ayatOfPage(604)).length).toBe(ayatOfPage(604).length + 3);
    });

    it('does not say the basmala twice with a reciter whose files hold it', function () {
        expect(tracksOf(surah(112), 'ar.ahmedajamy').map((track) => track.audioId)).toEqual([6222, 6223, 6224, 6225]);
    });

    it('goes to the ayah before or after, with its basmala', function () {
        // بسملة، 112:1, 2, 3, 4, بسملة، 113:1…
        const tracks = tracksOf(ayatOfPage(604));
        expect(neighbour(tracks, 0, 1)).toBe(2);
        expect(neighbour(tracks, 1, 1)).toBe(2);
        expect(neighbour(tracks, 2, -1)).toBe(0);
        expect(neighbour(tracks, 4, 1)).toBe(5);
        expect(neighbour(tracks, 7, -1)).toBe(5);
        expect(neighbour(tracks, 1, -1)).toBe(-1);
        expect(neighbour(tracks, tracks.length - 1, 1)).toBe(-1);
        expect(neighbour([], 0, 1)).toBe(-1);
    });

    it('remembers the reciter and the repetition, and ignores anything unknown', function () {
        const box = {};
        const storage = () => ({ getItem: (key) => box[key] ?? null, setItem: (key, value) => (box[key] = value) });
        expect(readRecitation(storage)).toEqual({ reciter: RECITERS[0].id, repeat: '1' });
        saveRecitation(storage, { reciter: 'ar.minshawi', repeat: 'all' });
        expect(readRecitation(storage)).toEqual({ reciter: 'ar.minshawi', repeat: 'all' });
        for (const text of ['{', 'null', '{"reciter":"x","repeat":7}']) {
            expect(readRecitation(() => ({ getItem: () => text }))).toEqual({ reciter: RECITERS[0].id, repeat: '1' });
        }
        expect(readRecitation(() => { throw new Error('blocked'); }).repeat).toBe('1');
    });
});
