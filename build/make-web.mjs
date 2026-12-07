// Builds the web version of Margin's Search into D:\Steelfable\website\app (served at steelfable.com/app/).
// Run from D:\Margin:  node build/make-web.mjs
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const OUT = 'D:/Steelfable/website/app/';
const R = 'src/renderer/';
// Indent and Fluent's web versions are built into app/indent and app/fluent by their own builds.
for (const name of existsSync(OUT) ? readdirSync(OUT) : []) if (!['indent', 'fluent'].includes(name)) rmSync(OUT + name, { recursive: true, force: true });
mkdirSync(OUT + 'views', { recursive: true });
// The whole desktop interface is reused; only the shim behind window.margin differs (src/web/shim.js).
const copyDir = (from, to) => cpSync(from, to, { recursive: true });
for (const f of readdirSync(R).filter((n) => n.endsWith('.js') && n !== 'app.js')) cpSync(R + f, OUT + f);
cpSync(R + 'styles.css', OUT + 'styles.css');
copyDir(R + 'views', OUT + 'views');
copyDir(R + 'locales', OUT + 'locales');
for (const f of ['shim.js', 'session.js', 'apps.js', 'apps.css', 'web.css', 'android-google.html', 'android-google.js', 'android-auth.js']) cpSync('src/web/' + f, OUT + f);

// Edits to the desktop code for the browser. Each must still match, so a change to the desktop screens cannot slip past unnoticed.
const patch = (text, edits) => edits.reduce((out, [from, to]) => {
  if (!out.includes(from)) throw new Error('make-web: no longer found: ' + from.slice(0, 60));
  return out.replace(from, to);
}, text);
writeFileSync(
  OUT + 'app.js',
  patch(readFileSync(R + 'app.js', 'utf8').replace(/\r\n/g, '\n'), [
    ["h('span.ver', {}, 'v' + S.version)", "h('span.ver', {}, 'web')"],
    ["import { t, tn, setLang } from './i18n.js';", "import { t, tn, setLang } from './i18n.js';\nimport { appSwitcher } from './apps.js';"],
    ["h('button.btn.sm.buy', { type: 'button', onclick: () => window.margin.openPricing() }, t('Upgrade')),", "h('button.btn.sm.buy', { type: 'button', onclick: () => window.margin.openPricing() }, t('Upgrade')),"],
    ["t('No streak'),\n        ),\n      ),\n    ),\n  );\n}\n\nfunction wireDragDrop", "t('No streak'),\n        ),\n      ),\n    ),\n    appSwitcher('Margin'),\n  );\n}\n\nfunction wireDragDrop"],
  ]),
);
// On the web the data is in the browser, and there is no folder to open or update to install.
writeFileSync(
  OUT + 'views/settings.js',
  patch(readFileSync(R + 'views/settings.js', 'utf8'), [
    ['Papers, levels and progress live in a folder on this computer. To write', 'Papers, levels and progress are saved in this browser. To write'],
    ["h('div', {}, h('button.btn.sm.secondary', { onclick: () => window.margin.openData() }, iconEl('folder'), t('Open data folder'))),", 'null,'],
  ]),
);

// The desktop code is CommonJS; wrap it as a module so the web version never has a second copy to keep in step.
// `uses` swaps each require() for what the browser has in its place; `head` is what that needs imported.
const wrap = (src, out, { head = '', uses = {}, umd = false } = {}) => {
  let code = readFileSync(src, 'utf8');
  for (const [from, to] of Object.entries(uses)) {
    if (!code.includes(from)) throw new Error('make-web: no longer found in ' + src + ': ' + from);
    code = code.replaceAll(from, to);
  }
  writeFileSync(OUT + out, `${head}\nconst module = { exports: {} };${umd ? ' const exports = module.exports;' : ''}\n${code}\nexport default module.exports;\n`);
};
const NM = 'node_modules/';
wrap('src/main/bank.js', 'bank-core.js');
wrap('src/main/srs.js', 'srs-core.js');
wrap('src/main/plan.js', 'plan-core.js');
wrap('src/main/paywall.js', 'paywall-core.js');
wrap('src/main/syncmerge.js', 'syncmerge-core.js');
wrap('src/main/syncrun.js', 'syncrun-core.js', { head: "import syncmerge from './syncmerge-core.js';", uses: { "require('./syncmerge')": 'syncmerge' } });
wrap('src/main/exam.js', 'exam-core.js', { head: "import srsDep from './srs-core.js';", uses: { "require('./srs')": 'srsDep' } });
wrap('src/main/groups.js', 'groups-core.js', {
  head: "import * as shared from './shared.js'; import srsDep from './srs-core.js'; import examDep from './exam-core.js';",
  uses: { "require('./ai')": 'shared', "require('./account')": 'shared', "require('./srs')": 'srsDep', "require('./exam')": 'examDep' },
});
wrap('src/main/extract.js', 'extract-core.js', { head: "import JSZipDep from './jszip-core.js';", uses: { "require('jszip')": 'JSZipDep' } });
wrap(NM + 'jszip/dist/jszip.min.js', 'jszip-core.js', { umd: true });
wrap(NM + 'mammoth/mammoth.browser.min.js', 'mammoth-core.js', { umd: true });
cpSync('src/web/shared.js', OUT + 'shared.js');
cpSync('src/web/office.js', OUT + 'office.js');
writeFileSync(OUT + 'languages.js', 'export default ' + JSON.stringify(createRequire(import.meta.url)('../src/main/ai.js').LANGUAGES) + ';\n');

// Fonts: the website already serves them.
const face = (family, file, weight, style = 'normal') => `@font-face { font-family: '${family}'; src: url('/assets/fonts/${file}.woff2') format('woff2'); font-weight: ${weight}; font-style: ${style}; font-display: swap; }`;
writeFileSync(
  OUT + 'fonts.css',
  [
    face('Source Serif 4', 'source-serif-4-latin-400-normal', 400),
    face('Source Serif 4', 'source-serif-4-latin-400-italic', 400, 'italic'),
    face('Source Serif 4', 'source-serif-4-latin-700-normal', '600 700'),
    face('IBM Plex Sans', 'ibm-plex-sans-latin-400-normal', '400 500'),
    face('IBM Plex Sans', 'ibm-plex-sans-latin-600-normal', 600),
    face('IBM Plex Mono', 'ibm-plex-mono-latin-400-normal', '400 500'),
    face('IBM Plex Mono', 'ibm-plex-mono-latin-600-normal', 600),
  ].join('\n') + '\n',
);

writeFileSync(
  OUT + 'index.html',
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Margin</title>
    <meta name="description" content="Margin in your browser: practice questions for Dutch exams, and your own papers turned into lessons." />
    <link rel="icon" href="/assets/favicon-margin.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="fonts.css" />
    <link rel="stylesheet" href="styles.css" />
    <link rel="stylesheet" href="apps.css" />
    <link rel="stylesheet" href="web.css" />
  </head>
  <body>
    <div class="shell" id="shell">
      <aside class="sidebar" id="sidebar"></aside>
      <main class="view" id="view"></main>
    </div>
    <header class="titlebar" id="topbar"></header>
    <div class="drop-overlay" aria-hidden="true">
      <div class="stack">
        <p class="label">Drop to add</p>
        <p class="h2">Let go of the file anywhere</p>
      </div>
    </div>
    <button type="button" class="exit-full" id="exit-full">Exit full screen · F11</button>
    <div class="toast" id="toast" role="status"></div>
    <script type="module" src="shim.js"></script>
    <script type="module" src="app.js"></script>
  </body>
</html>
`,
);
console.log('built', readdirSync(OUT).join(', '));
