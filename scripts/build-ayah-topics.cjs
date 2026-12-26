// Build data/quran-topics.json from the reviewed lists in ml/ayah-topics (see its README).
// Usage: node scripts/build-ayah-topics.cjs
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const lines = (file) => fs.readFileSync(path.join(root, 'ml/ayah-topics', file), 'utf8')
    .split('\n').map((line) => line.trim()).filter(Boolean);

const chapters = [];
const topics = new Map();
for (const line of lines('topics.txt')) {
    if (line.startsWith('#')) {
        chapters.push({ id: chapters.length + 1, title: line.slice(1).trim() });
        continue;
    }
    const [, id, title] = line.match(/^(\S+)\s+(.+)$/);
    if (topics.has(id)) throw new Error(`The topic ${id} is listed twice.`);
    topics.set(id, { id, chapter: chapters.at(-1).id, title, refs: {} });
}

const seen = new Set();
let surah = 0;
for (const line of lines('ayat.txt')) {
    if (line.startsWith('#')) {
        surah = Number(line.slice(1));
        continue;
    }
    const [range, ...codes] = line.split(/\s+/);
    const [from, to = from] = range.split('-').map(Number);
    if (!codes.length) throw new Error(`${surah}:${range} has no topic.`);
    for (let ayah = from; ayah <= to; ayah += 1) {
        const key = surah + ':' + ayah;
        if (seen.has(key)) throw new Error(`${key} is listed twice.`);
        seen.add(key);
    }
    for (const code of codes) {
        const topic = topics.get(code);
        if (!topic) throw new Error(`${surah}:${range} has the unknown topic ${code}.`);
        const refs = topic.refs[surah] ||= [];
        const last = refs.at(-1);
        if (last && last[1] === from - 1) last[1] = to;
        else refs.push([from, to]);
    }
}

// The tafsir files have one text for each ayah, so they give the expected ayat.
for (let id = 1; id <= 114; id += 1) {
    const texts = JSON.parse(fs.readFileSync(path.join(root, `data/tafsir-muyassar/${id}.json`), 'utf8'));
    texts.forEach((_, index) => {
        if (!seen.delete(`${id}:${index + 1}`)) throw new Error(`${id}:${index + 1} is missing.`);
    });
}
if (seen.size) throw new Error(`These ayat do not exist: ${[...seen].join(', ')}`);

const compact = (refs) => Object.fromEntries(Object.entries(refs).map(([id, list]) =>
    [id, list.map(([from, to]) => from === to ? from : [from, to])]));
const head = {
    version: 2,
    source: {
        title: 'التفسير الميسر',
        publisher: 'مركز تفسير للدراسات القرآنية',
        site: 'https://tafsir.net',
        license: 'https://creativecommons.org/licenses/by/4.0/',
    },
    chapters,
};
const rows = [...topics.values()].map((topic) => '  ' + JSON.stringify({ ...topic, refs: compact(topic.refs) })).join(',\n');
fs.writeFileSync(path.join(root, 'data/quran-topics.json'), JSON.stringify(head).slice(0, -1) + ',"topics":[\n' + rows + '\n]}\n');
console.log(`${topics.size} topics in ${chapters.length} chapters.`);
