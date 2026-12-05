// Builds the web version of Margin's Search into D:\Steelfable\website\app (served at steelfable.com/app/).
// Run from D:\Margin:  node build/make-web.mjs
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';

const OUT = 'D:/Steelfable/website/app/';
const R = 'src/renderer/';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT + 'views', { recursive: true });
for (const f of ['ui.js', 'i18n.js', 'styles.css']) cpSync(R + f, OUT + f);
cpSync(R + 'views/bank.js', OUT + 'views/bank.js');
cpSync(R + 'locales', OUT + 'locales', { recursive: true });
for (const f of ['main.js', 'shim.js', 'web.css']) cpSync('src/web/' + f, OUT + f);

// The desktop code is CommonJS; wrap it as a module so the web version never has a second copy to keep in step.
writeFileSync(OUT + 'bank-core.js', 'const module = { exports: {} };\n' + readFileSync('src/main/bank.js', 'utf8') + '\nexport default module.exports;\n');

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
    <title>Margin · Search</title>
    <meta name="description" content="Free practice questions for Dutch exams: HAVO and VWO. No account, no download." />
    <link rel="icon" href="/assets/favicon-margin.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="fonts.css" />
    <link rel="stylesheet" href="styles.css" />
    <link rel="stylesheet" href="web.css" />
  </head>
  <body>
    <div class="shell" id="shell">
      <aside class="sidebar" id="sidebar"></aside>
      <main class="view" id="view"></main>
    </div>
    <div class="toast" id="toast" role="status"></div>
    <script type="module" src="main.js"></script>
  </body>
</html>
`,
);
console.log('built', readdirSync(OUT).join(', '));
