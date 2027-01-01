# Angular and GitHub Pages releases

Angular runtime and build tools are pinned together in package.json and package-lock.json. Install with `npm ci` on a supported Node.js version. Run `npm start` for a development server and `npm test` for the Jasmine corpus and search tests.

1. Run `npm run release` to build the production Angular app. It writes the root index.html and version.json and copies content-addressed bundles to assets/angular. The source modules use the original Quran corpus and query builder, so existing model hashes and same-origin model URLs remain valid.
2. Run `npm run check:release` to check the source fingerprint and every recorded release file. Serve the repository root through an HTTP server under `/quran/` and run the Playwright checks in this directory. The same release also works from a project subdirectory.
3. Commit the source and generated release together and push to gh-pages without changing history. Verify the Pages build, live version.json and the saved-link route.
4. To publish the Angular build somewhere else, serve dist/quran/browser from `npm run build` and include dist/quran/3rdpartylicenses.txt. The Pages release packages those dependency notices next to its Angular bundles.

The questions page is hidden since 2026-12-28: its links are not shown and `#!/questions` opens the search page. To bring it back, set `questionsPageShown` to true in src/app/core/site-pages.mjs, build a release and run check-quran-questions.cjs. While it is hidden, run check-hidden-questions.cjs instead.

Page addresses hold their settings compressed (`q=v2.`, `state=v2.`, src/app/core/link-codec.mjs). Never edit the byte ranges or the dictionary there: shared links depend on them. The longer `v1.` links and the search library's `v1.` entries must keep opening; scripts/check-short-links.cjs checks this.

Hash routes preserve existing `#!/search`, `#!/surah`, `#!/questions`, `#!/roots`, `#!/statistics` and `#!/search-features` links. A stale published document reloads once with the current release ID and keeps the hash. While the app is open, a five-minute or visibility check offers the update. Development builds skip the release check.

D3 is bundled from the pinned npm dependency. The planner and the semantic verse worker still fetch their versioned, same-origin assets only on demand.

The Content-Security-Policy in src/index.html lets the page run only the site's own scripts and connect only to the site itself, except that the recitation in the reader plays audio files from cdn.islamic.network (`AUDIO_HOST` in src/app/reader/recitation.mjs). A new outside host, inline script or data service must be added there, or the browser blocks it.
