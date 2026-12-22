# Root finder and root search (البحث بالجذر)

Page: `#!/roots` (`src/app/roots/`, `src/app/core/quran-roots.mjs`). Everything runs in the browser; nothing is sent to a server.

## How a search works

1. **Exact lookup** (`data/quran-roots.json`). Every one of the 77,429 Quran words from the Quranic Arabic
   Corpus is in the index with its root, lemma and position, in the site's own spelling and in Uthmani spelling.
   Any Quran word, any root (`كتب`, `ك ت ب`), or any word listed in `data/extra_words.tsv` is answered exactly.
2. **Harakat options.** When the typed letters have more than one vowelling in the Quran, the page offers one
   choice per word (lemma), e.g. `علم` → `عِلْم` / `عَلِمَ` / `عَلَّمَ`. Typed harakat, or a written hamza seat
   (`إيمانهم` vs `أيمانهم`), narrow the choices and the roots.
3. **Model** (`models/quran-roots-v1`), only for words that are not in the index (e.g. `مكتبة`, `استغفار`).
   A character BiGRU classifier over the 1,651 Quran roots. Every letter (أ إ آ ٱ ة ى ؤ ئ kept distinct) and every
   harakah is its own token, so vowelled, partly vowelled and bare input all work. It shows its top roots with a
   confidence; ~0.9 MB of int8 weights, run in plain JavaScript (no ONNX runtime needed).
4. **Root → words and ayat** come from the index, never from a generative model, so the list is complete and
   contains no invented words. The user can untick forms, and "ابحث عن الصيغ المحددة في صفحة البحث" opens the
   main search with all selected forms as whole-word alternatives (same counts as the root page).

## Teaching it more words

Add lines to `data/extra_words.tsv` (`word<TAB>root`, the root must be a Quran root), then:

    python -m venv venv && venv/bin/pip install -r ml/quran-roots/requirements.txt
    venv/bin/python -I ml/quran-roots/scripts/rebuild.py --site .      # ~20 min on a 4-core CPU, no GPU
    npm run release

The new words are answered exactly at once (lookup) and are also learned by the model, which then generalises
to related words. `--holdout-eval` additionally runs the evaluation below first.

## Files

- `scripts/build_index.py` – corpus → `quran-roots.json` (aligns every corpus word to the site's ayah text)
- `scripts/make_training_data.py` – training set: real Quran spellings (vowelled / partly / bare), stems with
  other prefixes and suffixes, and sound roots in ~70 morphological patterns
- `scripts/train_root_model.py` – training, evaluation and int8 export
- `data/quran-morphology.txt` – Quranic Arabic Corpus v0.4, Arabic-script fork (GNU GPL)
- `data/modern_words.tsv` – 126 words outside the Quran used for evaluation
- `tests/` – parity check between PyTorch and the JavaScript model, index checks
