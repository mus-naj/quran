import { deflateSync, Inflate } from 'fflate';

/*
 * Text packed for a page address: one byte for each Arabic letter, then deflate, then URL-safe base64.
 *
 * Every link that was ever shared depends on the byte ranges and on the dictionary below.
 * Never edit them: a change needs a new link version, with this one kept for reading.
 */
const ranges = [
    [0x0000, 0x007f, 0x00], // ASCII
    [0x0620, 0x0671, 0x80], // Arabic letters and harakat
    [0x06d6, 0x06ed, 0xd2], // Quran signs
    [0xe000, 0xe00f, 0xea], // Marks of the search language, such as the ayah break
];
// Followed by the two bytes of any other UTF-16 unit.
const OTHER = 0xff;

// Text that links often repeat. The most common text is last, where it costs least.
const dictionary = pack(
    '{"question":"{"tab":"words","view":"start":1,"end":"ayah":"letter":"bars":20,"filter":"once":true,"sort":"alphabetical"' +
    '"shadda":true,"letterMode":"specific","mark":"َ","mark":"ِ","mark":"ُ","letterOptional":true,"join":"separate"' +
    '"repetition":"exact","repetition":"range","repetition":"zeroOrMore","minCount":1,"maxCount":3,"count":2' +
    '{"type":"capture"},{"type":"letter","value":"{"type":"letters"},{"type":"symbol","symbol":"ۖ","symbolMode":"after"' +
    '{"type":"context","value":"","direction":"before"{"type":"between","value":"","endValue":"","order":"either"' +
    '"gapMode":"adjacent","gapMode":"exact","gapCount":1,"gapMode":"range","gapMin":0,"gapMax":5,"gapMode":"any"' +
    '{"type":"exclude","scope":"word","choices":[{"value":"{"type":"alternatives","choices":[{"value":""},{"value":""}]}' +
    '{"type":"related","value":"","group":"{"type":"allRoots","roots":[{"value":"","root":"","lemmas":["","query":"' +
    '"rootWords":[{"text":"","root":"{"type":"root","value":"","root":"","lemmas":["","query":"(?:(?<= )(?= )|(?<= )(?= ))"' +
    '{"type":"sameAyah"},{"type":"ayahBreak","ayahMode":"anywhere"},{"type":"ayahBreak"},{"type":"words"},{"type":"word"},' +
    '"filter_results":"","filter_suwar":"","word_match":"whole","word_match":"starts","word_match":"ends"' +
    '"ayah":1,"surah":2,"s":"","request":"آية تحتوي على كلمة من جذر «» تتبعها كلمة من جذر «» تتبعها كلمة تبدأ بـ تنتهي بـ في سورة ' +
    '"remove_harakah":true,"search_only_from_beginning":true,"search_only_on_end":true,"exclude_part_of_words":true' +
    '"matchMode":"starts"}"matchMode":"ends"}"matchMode":"phrase"}"matchMode":"whole"},{"type":"text","value":"' +
    '"}],"remove_harakah":false,"search_only_from_beginning":false,"search_only_on_end":false,"exclude_part_of_words":false' +
    ',"request":"{"qb":[{"type":"text","value":"',
);

function pack(text) {
    const bytes = [];
    for (let index = 0; index < text.length; index++) {
        const unit = text.charCodeAt(index);
        const range = ranges.find(([first, last]) => unit >= first && unit <= last);
        if (range) bytes.push(unit - range[0] + range[2]);
        else bytes.push(OTHER, unit >> 8, unit & 0xff);
    }
    return Uint8Array.from(bytes);
}

function unpack(bytes) {
    let text = '';
    for (let index = 0; index < bytes.length; index++) {
        const byte = bytes[index];
        if (byte === OTHER) {
            if (index + 2 >= bytes.length) throw new Error('Incomplete link text');
            text += String.fromCharCode((bytes[++index] << 8) | bytes[++index]);
            continue;
        }
        const range = ranges.find(([first, last, start]) => byte >= start && byte <= start + last - first);
        if (!range) throw new Error('Unknown link text');
        text += String.fromCharCode(byte - range[2] + range[0]);
    }
    return text;
}

export function compressText(text) {
    let binary = '';
    for (const byte of deflateSync(pack(text), { level: 9, dictionary })) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Far above any real link. A small address can hold text that takes all the memory of the browser once expanded.
const LONGEST_TEXT = 2 ** 20;

function inflate(bytes) {
    const chunks = [];
    let length = 0;
    const stream = new Inflate({ dictionary }, (chunk) => {
        length += chunk.length;
        if (length > LONGEST_TEXT) throw new Error('Link text is too long');
        chunks.push(chunk);
    });
    // In small pieces, so that the length is checked before much is expanded.
    const step = 256;
    for (let start = 0; start < bytes.length || !start; start += step) {
        stream.push(bytes.slice(start, start + step), start + step >= bytes.length);
    }
    const all = new Uint8Array(length);
    let position = 0;
    for (const chunk of chunks) {
        all.set(chunk, position);
        position += chunk.length;
    }
    return all;
}

/** Throws when the text was not written by compressText(). */
export function expandText(encoded) {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    return unpack(inflate(Uint8Array.from(binary, (character) => character.charCodeAt(0))));
}
