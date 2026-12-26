// Build the static Angular shell and retain the already published corpus/model paths.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const repo = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(repo, file));
const hash = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const modelIndex = 'models/quran-questions-e5-v3/manifest.json';
if (JSON.parse(read(modelIndex)).quranSourceSha256 !== hash(read('js/data.js'))) {
    throw new Error('The questions index uses a different Quran corpus. Rebuild it with ml/quran-questions/build_index.py.');
}

function sources(directory) {
    return fs.readdirSync(path.join(repo, directory), { withFileTypes: true }).flatMap(entry => {
        if (entry.name === 'generated') return [];
        const relative = directory + '/' + entry.name;
        return entry.isDirectory() ? sources(relative) : [relative];
    });
}

const fingerprint = crypto.createHash('sha256');
const inputs = [
    ...sources('data/tafsir-muyassar'),
    ...sources('src'), 'style.css', 'angular.json', 'tsconfig.json', 'tsconfig.app.json',
    'package.json', 'package-lock.json', 'scripts/generate-quran-modules.cjs',
    'js/data.js', 'js/query-builder.js', 'js/quran-retrieval-worker.mjs', 'js/release.js',
    'data/quran-questions.json', 'models/planner.json', modelIndex,
    'data/quran-roots.json', 'data/quran-topics.json', 'models/quran-roots-v1/model.json', 'models/quran-roots-v1/weights.bin'
].sort();
for (const file of inputs) fingerprint.update(file).update(read(file));
const sourceHash = fingerprint.digest('hex');
const assetName = /^[\w.-]+\.(?:js|css|txt)$/;

if (process.argv.includes('--check')) {
    const version = JSON.parse(read('version.json'));
    if (version.sourceHash !== sourceHash || !/^[a-f0-9]{12}$/.test(version.build) ||
        hash(read('index.html')) !== version.indexHash || !Object.keys(version.assets || {}).length ||
        Object.entries(version.assets).some(([file, expected]) =>
            !assetName.test(file) || hash(read('assets/angular/' + version.build + '/' + file)) !== expected)) {
        throw new Error('Release files are stale. Run npm run release.');
    }
    console.log('Release ' + version.build);
    process.exit(0);
}

execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: 'inherit' });
const output = path.join(repo, 'dist/quran/browser');
const assets = Object.fromEntries(fs.readdirSync(output).filter(file => assetName.test(file)).sort().map(file =>
    [file, hash(fs.readFileSync(path.join(output, file)))]
));
if (!Object.keys(assets).some(file => /^main.*\.js$/.test(file))) {
    throw new Error('Angular build did not produce a browser entry point.');
}
const build = hash(sourceHash + JSON.stringify(assets)).slice(0, 12);
const licenseName = '3rdpartylicenses.txt';
const licensePath = path.join(output, '..', licenseName);
assets[licenseName] = hash(fs.readFileSync(licensePath));
const prefix = 'assets/angular/' + build + '/';
const target = path.join(repo, prefix);
fs.mkdirSync(target, { recursive: true });
for (const [file, expected] of Object.entries(assets)) {
    const destination = path.join(target, file);
    if (fs.existsSync(destination) && hash(fs.readFileSync(destination)) !== expected) {
        throw new Error('Refusing to overwrite a versioned release file: ' + destination);
    }
    fs.copyFileSync(file === licenseName ? licensePath : path.join(output, file), destination);
}
const index = fs.readFileSync(path.join(output, 'index.html'), 'utf8')
    .replace('name="quran-release" content="dev"', 'name="quran-release" content="' + build + '"')
    .replace(/\b(src|href)="([\w.-]+\.(?:js|css))"/g, function (attribute, name, file) {
        return Object.hasOwn(assets, file) ? name + '="' + prefix + file + '"' : attribute;
    });
fs.writeFileSync(path.join(repo, 'index.html'), index);
fs.writeFileSync(path.join(repo, 'version.json'), JSON.stringify({ build, sourceHash, indexHash: hash(index), assets }, null, 2) + '\n');
console.log('Release ' + build);
