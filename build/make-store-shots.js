// Renders the Play Store phone screenshots (1080x1920) and feature graphic from the mock app with demo data.
// Run with: npx electron build/make-store-shots.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = process.argv[2] || path.join(root, 'mobile/store');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Clicks the first button whose text matches, so a renamed screen fails loudly instead of shooting the wrong one.
const click = (re) => `(() => { const b = [...document.querySelectorAll('button')].find((x) => ${re}.test(x.textContent.trim())); if (!b) throw new Error('no button ' + ${re}); b.click(); })()`;
const nav = (n) => `document.querySelectorAll('.nav button')[${n}].click()`;
const every = { today: [], search: [nav(1)], library: [nav(2)], review: [nav(3)], exams: [nav(4)], tools: [nav(5)], groups: [nav(6)], progress: [nav(7)], settings: [nav(8)], paper: [nav(2), `document.querySelector('.continue .btn.secondary, .table tbody tr button, .table tbody tr').click()`], level: [nav(2), click(/^Continue/)] };
const screens = {
  '1-today': [],
  '2-library': [click(/^Library/)],
  '3-level': [click(/^Library/), click(/^Continue/)],
  '4-review': [click(/^Review/)],
  '5-progress': [click(/^Progress/)],
};

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  // DevTools emulation: a true 360x640 phone at 3x, however small the PC screen is.
  win.webContents.debugger.attach();
  const cdp = (cmd, args) => win.webContents.debugger.sendCommand(cmd, args);
  for (const [name, steps] of Object.entries(process.argv[2] ? every : screens)) {
    await win.loadFile(path.join(root, 'dev/mock.html'), { query: { s: 'shots', t: 'light' } });
    win.webContents.setZoomFactor(1); // Electron remembers zoom per page between runs
    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 3, mobile: false });
    await win.webContents.insertCSS('::-webkit-scrollbar { display: none; }');
    // A real <link> after styles.css, so the phone rules win the cascade as they do in the web build.
    await win.webContents.executeJavaScript(`document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '../src/web/web.css' }))`);
    await wait(900);
    console.log(name);
    for (const js of steps) { await win.webContents.executeJavaScript(js); await wait(2000); }
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', {})).data, 'base64'));
  }
  if (process.argv[2]) return app.quit();
  // Feature graphic, drawn on the mock page so the app's own fonts are already loaded.
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false });
  // Flat diagonal bands on the right, light to dark, with two phones of the app on top.
  const bands = [[720, '#ecc9ad'], [800, '#d9744f'], [870, '#b5462b'], [930, '#8e3620'], [980, '#5b2f22']]
    .map(([x, c]) => `<polygon points="${x},0 1024,0 1024,500 ${x - 300},500" fill="${c}"/>`).join('');
  const shot = (file, left, top) => `<div style="position:absolute;left:${left}px;top:${top}px;width:226px;border:7px solid #1a1917;border-radius:30px;overflow:hidden;background:#1a1917"><img src="${require('url').pathToFileURL(path.join(out, file))}" style="display:block;width:100%"></div>`;
  const feature = `<div style="position:fixed;inset:0;z-index:99;background:#f2efe7;color:#1a1917;overflow:hidden">
    <svg width="1024" height="500" style="position:absolute;inset:0">${bands}</svg>
    ${shot('1-today.png', 790, 150)}${shot('3-level.png', 560, 70)}
    <div style="position:absolute;left:64px;top:84px;width:440px">
      <p style="margin:0;font:700 32px var(--serif)">Margin <span style="display:inline-block;width:10px;height:10px;background:#b5462b"></span></p>
      <div style="height:3px;background:#1a1917;margin:22px 0 28px"></div>
      <p style="margin:0;font:700 46px/1.14 var(--serif)">Turn any paper into a route you can finish.</p></div></div>`;
  await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(feature)}; document.fonts.ready.then(() => true)`);
  await wait(500);
  fs.writeFileSync(path.join(out, 'feature-1024x500.png'), Buffer.from((await cdp('Page.captureScreenshot', {})).data, 'base64'));
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
