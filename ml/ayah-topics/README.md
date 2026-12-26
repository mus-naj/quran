# Topics of the ayat

- `topics.txt`: the topic list. `# chapter`, then `code title` lines. Codes are saved in links, so do not rename them.
- `ayat.txt`: the topics of every ayah. `#surah`, then `ayah codes` or `from-to codes` lines.

Claude (an AI model) assigned the topics while reading التفسير الميسر of every ayah. No scholar has reviewed them.
The tafsir states what an ayah says; which topics that belongs to is a judgement, so corrections are welcome in `ayat.txt`.

After a change run `node scripts/build-ayah-topics.cjs`. It rebuilds `data/quran-topics.json` and stops
if an ayah is missing, repeated or has an unknown code.

`data/tafsir-muyassar/<surah>.json` holds the text of التفسير الميسر, one string for each ayah.
It is unchanged except that a digitizer's footnote was removed from 27:25.
Neighbouring ayat often share one text, because the book explains them together.
Source: Tafsir Center (https://tafsir.net), CC BY 4.0, through
https://huggingface.co/datasets/quranlab/quran-tafsir (config `tafsir-muyassar-ar`).
