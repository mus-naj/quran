// The visitor's reading settings and last place, kept in this browser only.
const KEY = 'quran-reader';
export const SCALES = [0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75];

/** Storage can be full, blocked or edited by hand: anything unreadable counts as not set. */
export function readSettings(storage) {
    let saved;
    try {
        saved = JSON.parse(storage().getItem(KEY));
    } catch {
        saved = null;
    }
    const last = saved?.last;
    return {
        scale: SCALES.includes(saved?.scale) ? saved.scale : 1,
        night: saved?.night === true,
        last: typeof last?.label === 'string' && /^#!\/surah\?(?:id|page)=\d+#[\w-]+$/.test(last.href)
            ? { label: last.label, href: last.href }
            : undefined,
    };
}

export function saveSettings(storage, settings) {
    try {
        storage().setItem(KEY, JSON.stringify(settings));
    } catch {
        // Reading goes on without remembering.
    }
}
