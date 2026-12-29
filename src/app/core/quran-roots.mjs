/* Root search: find the root of an Arabic word, then every Quran word and ayah built on that root.
 *
 * 1. Exact lookup in data/quran-roots.json (Quranic Arabic Corpus morphology, every Quran word).
 * 2. For words that are not in the Quran, a small character-level BiGRU (models/quran-roots-v1)
 *    predicts the most likely Quran roots. It runs here in plain JavaScript; nothing is sent anywhere.
 * 3. The root's words come from the index, never from a generative model, so the list is complete
 *    and contains no invented words.
 */
import { readerLinks } from './mushaf.mjs';

var QuranRoots = (function () {
    'use strict';

    var INDEX_URL = 'data/quran-roots.json';
    var MODEL_DIR = 'models/quran-roots-v1/';
    var DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
    var NOT_LETTER = /[^\u0621-\u064A]/g;
    var HAS_LETTER = /[\u0621-\u064A\u0671]/;
    var LETTER_MAP = {'\u0671': 'ا', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'ء', 'ئ': 'ء'};
    var POS_LABELS = {N: 'اسم', V: 'فعل', ADJ: 'صفة', PN: 'اسم علم', ACT_PCPL: 'اسم فاعل', PASS_PCPL: 'اسم مفعول', VN: 'مصدر', P: 'حرف'};

    // Same skeleton as ml/quran-roots/arabic.py (normalize_word).
    function normalizeWord(text) {
        return String(text || '').replace(DIACRITICS, '').replace(/[\u0671أإآىةؤئ]/g, function (c) { return LETTER_MAP[c]; }).replace(NOT_LETTER, '');
    }

    // Model input: every letter (in its written shape) and every harakah is one token, marks in a fixed order.
    // Same as modelText in ml/quran-roots/scripts/arabic.py.
    var MARK_ORDER = '\u0651\u064E\u064F\u0650\u064B\u064C\u064D\u0652\u0670\u0653\u0654\u0655';
    var SUKUN = '\u0652';
    var NOT_MODEL_CHAR = new RegExp('[^\u0621-\u063A\u0641-\u064A\u0671' + MARK_ORDER + ']', 'g');
    function modelText(text) {
        var out = [], marks = [];
        function flush() {
            marks.filter(function (m, i) { return marks.indexOf(m) === i; })
                .sort(function (a, b) { return MARK_ORDER.indexOf(a) - MARK_ORDER.indexOf(b); })
                .forEach(function (m) { out.push(m); });
            marks = [];
        }
        Array.from(String(text || '').replace(NOT_MODEL_CHAR, '')).forEach(function (ch) {
            if (MARK_ORDER.indexOf(ch) >= 0) { if (out.length) marks.push(ch); } else { flush(); out.push(ch); }
        });
        flush();
        return out.join('');
    }

    // Letters with the harakat written on each: [{letter (normalised), marks: 'ـَ...'}]
    function clusters(text) {
        var out = [];
        Array.from(modelText(text)).forEach(function (ch) {
            if (MARK_ORDER.indexOf(ch) >= 0) out[out.length - 1].marks += ch;
            else out.push({letter: normalizeWord(ch), raw: ch, marks: ''});
        });
        return out.filter(function (c) { return c.letter; });
    }

    // Does a fully vowelled Quran form agree with every harakah the user typed?
    function compatible(typed, form) {
        var a = clusters(typed), b = clusters(form);
        if (a.length !== b.length) return false;
        return a.every(function (c, i) {
            if (c.letter !== b[i].letter) return false;
            if ('أإآؤئة'.indexOf(c.raw) >= 0 && c.raw !== b[i].raw) return false;  // a written hamza seat or ta marbuta counts
            return Array.from(c.marks).every(function (m) {
                if (m === SUKUN) return b[i].marks.replace(SUKUN, '').replace('\u0670', '') === '' ;
                return b[i].marks.indexOf(m) >= 0;
            });
        });
    }

    // One option per Quran word (lemma): عِلْمٌ / عِلْمٍ / عِلْمَ are one choice, عِلْم and عَلِمَ are two.
    function groupVowellings(options) {
        var groups = {}, order = [];
        options.slice().sort(function (a, b) { return b.count - a.count; }).forEach(function (v) {
            var key = v.rootId + '|' + v.lemmaIndex;
            if (!groups[key]) {
                groups[key] = {text: v.text, rootId: v.rootId, root: v.root, lemma: v.lemma, count: 0, formIndexes: [], spellings: []};
                order.push(key);
            }
            groups[key].count += v.count;
            groups[key].formIndexes.push(v.formIndex);
            groups[key].spellings.push(v.text);
        });
        return order.map(function (k) { return groups[k]; }).sort(function (a, b) { return b.count - a.count; });
    }

    function siteTokens(text) {
        return String(text).split(/\s+/).filter(function (token) { return HAS_LETTER.test(token); });
    }

    // ---- model -------------------------------------------------------------------------------
    function RootModel(manifest, buffer) {
        var self = this;
        self.manifest = manifest;
        self.roots = manifest.roots;
        self.hidden = manifest.hidden;
        self.layers = manifest.layers;
        self.maxLen = manifest.max_len;
        self.charId = {};
        Array.from(manifest.alphabet).forEach(function (c, i) { self.charId[c] = i + 2; });
        self.t = {};
        manifest.tensors.forEach(function (spec) {
            var size = spec.shape.reduce(function (a, b) { return a * b; }, 1);
            if (spec.dtype === 'int8') {
                var rows = spec.shape[0], cols = spec.shape[1];
                var scale = new Float32Array(buffer, spec.offset, rows);
                var q = new Int8Array(buffer, spec.offset + rows * 4, size);
                var w = new Float32Array(size);
                for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) w[r * cols + c] = q[r * cols + c] * scale[r];
                self.t[spec.name] = {data: w, rows: rows, cols: cols};
            } else {
                self.t[spec.name] = {data: new Float32Array(buffer, spec.offset, size), rows: spec.shape[0], cols: 1};
            }
        });
    }

    function matVec(m, v, out, outOffset) {
        for (var r = 0; r < m.rows; r++) {
            var s = 0, base = r * m.cols;
            for (var c = 0; c < m.cols; c++) s += m.data[base + c] * v[c];
            out[outOffset + r] = s;
        }
    }

    function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }

    // One GRU direction over a sequence of input vectors (PyTorch gate order r, z, n).
    RootModel.prototype.runDirection = function (inputs, suffix) {
        var H = this.hidden, wih = this.t['gru.weight_ih' + suffix], whh = this.t['gru.weight_hh' + suffix];
        var bih = this.t['gru.bias_ih' + suffix].data, bhh = this.t['gru.bias_hh' + suffix].data;
        var h = new Float32Array(H), gi = new Float32Array(3 * H), gh = new Float32Array(3 * H), outputs = [];
        for (var t = 0; t < inputs.length; t++) {
            matVec(wih, inputs[t], gi, 0);
            matVec(whh, h, gh, 0);
            var next = new Float32Array(H);
            for (var j = 0; j < H; j++) {
                var r = sigmoid(gi[j] + bih[j] + gh[j] + bhh[j]);
                var z = sigmoid(gi[H + j] + bih[H + j] + gh[H + j] + bhh[H + j]);
                var n = Math.tanh(gi[2 * H + j] + bih[2 * H + j] + r * (gh[2 * H + j] + bhh[2 * H + j]));
                next[j] = (1 - z) * n + z * h[j];
            }
            h = next;
            outputs.push(h);
        }
        return outputs;
    };

    RootModel.prototype.predict = function (word, k) {
        var self = this, chars = Array.from(modelText(word)).slice(0, self.maxLen);
        if (!chars.length) return [];
        var emb = self.t['emb.weight'];
        var inputs = chars.map(function (c) {
            var id = self.charId[c] || 1;
            return emb.data.subarray(id * emb.cols, (id + 1) * emb.cols);
        });
        var fwdLast, bwdFirst;
        for (var layer = 0; layer < self.layers; layer++) {
            var fwd = self.runDirection(inputs, '_l' + layer);
            var bwd = self.runDirection(inputs.slice().reverse(), '_l' + layer + '_reverse').reverse();
            fwdLast = fwd[fwd.length - 1];
            bwdFirst = bwd[0];
            inputs = fwd.map(function (f, i) {
                var joined = new Float32Array(2 * self.hidden);
                joined.set(f, 0); joined.set(bwd[i], self.hidden);
                return joined;
            });
        }
        var top = new Float32Array(2 * self.hidden);
        top.set(fwdLast, 0); top.set(bwdFirst, self.hidden);
        var logits = new Float32Array(self.roots.length);
        matVec(self.t['out.weight'], top, logits, 0);
        var bias = self.t['out.bias'].data, max = -Infinity, sum = 0, i;
        for (i = 0; i < logits.length; i++) { logits[i] += bias[i]; if (logits[i] > max) max = logits[i]; }
        for (i = 0; i < logits.length; i++) { logits[i] = Math.exp(logits[i] - max); sum += logits[i]; }
        var order = Array.from(logits.keys()).sort(function (a, b) { return logits[b] - logits[a]; }).slice(0, k || 3);
        return order.map(function (j) { return {root: self.roots[j], probability: logits[j] / sum}; });
    };

    // ---- index -------------------------------------------------------------------------------
    function RootIndex(data) {
        var self = this;
        self.data = data;
        self.roots = data.roots;
        self.rootByKey = {};
        data.roots.forEach(function (root, i) {
            var key = normalizeWord(root);
            (self.rootByKey[key] = self.rootByKey[key] || []).push(i);
        });
        // every vowelled spelling of a Quran word, by its bare skeleton
        self.vowellings = {};
        data.forms.forEach(function (forms, rootId) {
            forms.forEach(function (entry, formIndex) {
                var key = normalizeWord(entry[0]);
                (self.vowellings[key] = self.vowellings[key] || []).push(
                    {text: entry[0], rootId: rootId, root: data.roots[rootId], formIndex: formIndex, lemmaIndex: entry[1], lemma: data.lemmas[entry[1]][0], count: entry[2].length});
            });
        });
    }

    RootIndex.prototype.rootId = function (root) { return this.roots.indexOf(root); };

    RootIndex.prototype.occurrenceCount = function (rootId) {
        return this.data.forms[rootId].reduce(function (n, form) { return n + form[2].length; }, 0);
    };

    // Candidate roots for what the user typed: a root, letters of a root, or any word.
    RootIndex.prototype.candidates = function (input, model) {
        var self = this, found = [], seen = {};
        function add(rootId, source, extra) {
            if (rootId < 0 || seen[rootId]) return;
            seen[rootId] = true;
            found.push(Object.assign({rootId: rootId, root: self.roots[rootId], source: source, occurrences: self.occurrenceCount(rootId)}, extra || {}));
        }
        var tokens = String(input || '').trim().split(/[\s\-ـ،,]+/).filter(Boolean);
        if (!tokens.length) return {candidates: [], vowellings: [], needsModel: false};
        var vowellings = [];
        var asRoot = tokens.every(function (t) { return normalizeWord(t).length === 1; }) ? tokens.join('') : null;
        if (asRoot) tokens = [asRoot];
        var needsModel = [];
        tokens.forEach(function (token) {
            var key = normalizeWord(token);
            if (!key) return;
            (self.rootByKey[key] || []).forEach(function (id) { add(id, 'root', {word: token}); });
            if (key.length === 2) {  // doubled roots are written with three letters: رد -> ردد
                (self.rootByKey[key + key[1]] || []).forEach(function (id) { add(id, 'root', {word: token}); });
            }
            var hits = self.data.lookup[key];
            var all = self.vowellings[key] || [];
            var options = all.filter(function (v) { return compatible(token, v.text); });
            if (options.length && options.length < all.length) {
                // the typed harakat decide between roots that share the same letters
                var keep = {};
                options.forEach(function (v) { keep[v.rootId] = true; });
                hits = (hits || []).filter(function (h) { return keep[h[0]]; });
            }
            if (!asRoot) groupVowellings(options).forEach(function (v) { v.word = token; vowellings.push(v); });
            if (hits && hits.length) {
                var total = hits.reduce(function (n, h) { return n + h[1]; }, 0);
                hits.forEach(function (h) { add(h[0], 'word', {word: token, share: h[1] / total}); });
            } else if (!asRoot) {
                needsModel.push(token);
            }
        });
        if (found.length) needsModel = [];  // the model only guesses when nothing matched exactly
        if (model) {
            needsModel.forEach(function (token) {
                model.predict(token, 3).forEach(function (p) {
                    if (p.probability >= 0.03) add(self.rootId(p.root), 'model', {word: token, probability: p.probability});
                });
            });
            needsModel = [];
        }
        return {candidates: found, vowellings: vowellings, needsModel: needsModel.length > 0};
    };

    // Everything built on one root: lemmas with their forms, and the ayat they occur in.
    RootIndex.prototype.details = function (rootId) {
        var self = this, lemmas = {}, order = [];
        self.data.forms[rootId].forEach(function (entry, formIndex) {
            var lemma = self.data.lemmas[entry[1]];
            if (!lemmas[entry[1]]) {
                lemmas[entry[1]] = {lemma: lemma[0], pos: lemma[2], posLabel: POS_LABELS[lemma[2]] || '', forms: [], count: 0};
                order.push(entry[1]);
            }
            var occurrences = entry[2].map(function (packed) {
                var span = 0;
                if (Array.isArray(packed)) { span = packed[1]; packed = packed[0]; }
                return {ayah: Math.floor(packed / 256), token: packed % 256, span: span};
            });
            lemmas[entry[1]].forms.push({id: formIndex, text: entry[0], plain: entry[0].replace(DIACRITICS, ''), count: occurrences.length, occurrences: occurrences});
            lemmas[entry[1]].count += occurrences.length;
        });
        var groups = order.map(function (id) { return lemmas[id]; }).sort(function (a, b) { return b.count - a.count; });
        groups.forEach(function (g) { g.forms.sort(function (a, b) { return b.count - a.count; }); });
        return {root: self.roots[rootId], letters: Array.from(self.roots[rootId]).join(' '), lemmas: groups};
    };

    // Ayat (in Quran order) containing any of the given forms, with the matched tokens marked.
    function ayatFor(forms, allAyat) {
        var byAyah = {};
        forms.forEach(function (form) {
            form.occurrences.forEach(function (o) {
                var marks = byAyah[o.ayah] = byAyah[o.ayah] || {};
                for (var t = o.token; t <= o.token + o.span; t++) marks[t] = true;
            });
        });
        var found = Object.keys(byAyah).map(Number).sort(function (a, b) { return a - b; });
        var results = found.map(function (ayahIndex) {
            var ayah = allAyat[ayahIndex], marks = byAyah[ayahIndex], letterIndex = -1;
            var parts = String(ayah.text).split(/(\s+)/).filter(function (p) { return p.length; }).map(function (part) {
                if (/^\s+$/.test(part)) return {text: part, mark: false};
                if (HAS_LETTER.test(part)) letterIndex++;
                return {text: part, mark: HAS_LETTER.test(part) && !!marks[letterIndex]};
            });
            var position = 0, ranges = [];
            parts.forEach(function (part) {
                if (part.mark) ranges.push([position, position + part.text.length]);
                position += part.text.length;
            });
            return {index: ayahIndex, parts: parts, source: Object.assign({}, ayah, {ranges: ranges})};
        });
        var links = readerLinks(results.map(function (result) { return result.source; }));
        return results.map(function (result) {
            return {index: result.index, sura: result.source.sura_id, verse: result.source.verse_id, parts: result.parts,
                href: links.surah(result.source)};
        });
    }

    // Whole-word alternatives of the given words (exact vowelling), as QuranSearchBlocks expects.
    function formsQuery(forms) {
        var tokens = forms.map(function (f) { return '(?<= )' + f.text + '(?= )'; });
        return tokens.length === 1 ? tokens[0] : '(?:' + tokens.join('|') + ')';
    }

    // The settings of a search on the main page for any of the forms as whole words (exact vowelling).
    // With a root, the search page opens it as a «كلمات من جذر» part that the user can combine with others.
    function searchParameters(forms, root, word, lemmas) {
        var query = formsQuery(forms);
        if (!root) return {s: query};
        var block = {type: 'root', value: word || Array.from(root).join(' '), root: root, lemmas: lemmas || [], query: query};
        return {s: query, qb: JSON.stringify([block])};
    }

    var indexPromise = null, modelPromise = null;
    function loadIndex(fetchJson) {
        if (!indexPromise) {
            indexPromise = fetchJson(INDEX_URL).then(function (data) { return new RootIndex(data); });
            indexPromise.catch(function () { indexPromise = null; });
        }
        return indexPromise;
    }
    function loadModel(release) {
        if (!modelPromise) {
            var version = release ? '?v=' + encodeURIComponent(release) : '';
            modelPromise = Promise.all([
                fetch(MODEL_DIR + 'model.json' + version).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
                fetch(MODEL_DIR + 'weights.bin' + version).then(function (r) { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
            ]).then(function (parts) { return new RootModel(parts[0], parts[1]); });
            modelPromise.catch(function () { modelPromise = null; });
        }
        return modelPromise;
    }

    return {normalizeWord: normalizeWord, modelText: modelText, compatible: compatible, siteTokens: siteTokens, RootModel: RootModel, RootIndex: RootIndex,
        ayatFor: ayatFor, formsQuery: formsQuery, searchParameters: searchParameters, loadIndex: loadIndex, loadModel: loadModel};
})();

export { QuranRoots };
