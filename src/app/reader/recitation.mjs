// The recitation of the Quran, ayah by ayah: the reciters, the addresses of their files and the order of playing.
import { ayahKey } from '../core/mushaf.mjs';

/** The files of the Islamic Network (alquran.cloud), one for each ayah, numbered 1 to 6236. */
export const AUDIO_HOST = 'https://cdn.islamic.network';

// All of them recite Hafs, as the text of the site does. «rate» is the lightest good quality there is for each, and
// «saysBasmala» marks those whose files of the first ayat begin with the basmala. «ar.minshawimujawwad» is left out: its
// files are the same plain recitation as «ar.minshawi».
export const RECITERS = [
    { id: 'ar.alafasy', name: 'مشاري العفاسي', rate: 128 },
    { id: 'ar.husary', name: 'محمود خليل الحصري', rate: 128 },
    { id: 'ar.husarymujawwad', name: 'محمود خليل الحصري (مجوّد)', rate: 128 },
    { id: 'ar.minshawi', name: 'محمد صديق المنشاوي', rate: 128 },
    { id: 'ar.abdulbasitmurattal', name: 'عبد الباسط عبد الصمد', rate: 64 },
    { id: 'ar.abdulsamad', name: 'عبد الباسط عبد الصمد (مجوّد)', rate: 64, saysBasmala: true },
    { id: 'ar.abdurrahmaansudais', name: 'عبد الرحمن السديس', rate: 64 },
    { id: 'ar.saoodshuraym', name: 'سعود الشريم', rate: 64 },
    { id: 'ar.mahermuaiqly', name: 'ماهر المعيقلي', rate: 128 },
    { id: 'ar.hudhaify', name: 'علي الحذيفي', rate: 128 },
    { id: 'ar.muhammadayyoub', name: 'محمد أيوب', rate: 128 },
    { id: 'ar.shaatree', name: 'أبو بكر الشاطري', rate: 128 },
    { id: 'ar.ahmedajamy', name: 'أحمد العجمي', rate: 128, saysBasmala: true },
];

/** How often each ayah is heard; «all» starts the whole passage again at its end. */
export const REPEATS = ['1', '2', '3', '5', '10', 'all'];

const KEY = 'quran-recitation';

/** ayahId counts the ayat of the whole Quran from 1. */
export function audioUrl(reciterId, ayahId) {
    const { id, rate } = RECITERS.find((item) => item.id === reciterId) ?? RECITERS[0];
    return AUDIO_HOST + '/quran/audio/' + rate + '/' + id + '/' + ayahId + '.mp3';
}

/**
 * What is heard for a list of ayat. Most files of the first ayat hold no basmala, so it is taken from the first ayah of
 * the Quran, except in «الفاتحة», where it is an ayah, and «التوبة», which has none.
 */
export function tracksOf(ayat, reciterId) {
    const separate = !RECITERS.find((item) => item.id === reciterId)?.saysBasmala;
    return ayat.flatMap((ayah) => {
        const track = { ayah, audioId: ayah.ID, basmala: false };
        return separate && ayah.verse_id === 1 && ayah.sura_id !== 1 && ayah.sura_id !== 9
            ? [{ ayah, audioId: 1, basmala: true }, track]
            : [track];
    });
}

/** The first track of the ayah before or after the one being heard, or -1. */
export function neighbour(tracks, index, step) {
    const key = (track) => ayahKey(track.ayah.sura_id, track.ayah.verse_id);
    const here = tracks[index] && key(tracks[index]);
    let at = index;
    while (tracks[at] && key(tracks[at]) === here) at += step;
    if (!tracks[at]) return -1;
    while (tracks[at - 1] && key(tracks[at - 1]) === key(tracks[at])) at--;
    return at;
}

/** Storage can be blocked or edited by hand: anything unknown counts as not set. */
export function readRecitation(storage) {
    let saved;
    try {
        saved = JSON.parse(storage().getItem(KEY));
    } catch {
        saved = null;
    }
    return {
        reciter: RECITERS.some((item) => item.id === saved?.reciter) ? saved.reciter : RECITERS[0].id,
        repeat: REPEATS.includes(saved?.repeat) ? saved.repeat : '1',
    };
}

export function saveRecitation(storage, settings) {
    try {
        storage().setItem(KEY, JSON.stringify(settings));
    } catch {
        // Listening goes on without remembering.
    }
}
