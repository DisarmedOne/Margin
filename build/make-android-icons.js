// Renders the Android launcher icons, splash images and Play Store icon from the same mark as make-icon.js.
// Run with: npx electron build/make-android-icons.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const res = path.join(__dirname, '../mobile/android/app/src/main/res');
const font = fs.readFileSync(path.join(__dirname, '../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2')).toString('base64');

// Draws on a canvas so every file comes out at its exact pixel size, whatever the screen scaling.
function draw(w, h, mark, bg) {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  if (bg) {
    g.fillStyle = '#f2efe7';
    if (bg === 'round') { g.beginPath(); g.arc(w / 2, h / 2, w / 2, 0, 7); g.fill(); } else g.fillRect(0, 0, w, h);
  }
  g.font = '700 1000px S';
  const m = g.measureText('M');
  const left = m.actualBoundingBoxLeft, mw = left + m.actualBoundingBoxRight, mh = m.actualBoundingBoxAscent;
  const dot = mw * 0.16, gap = mw * 0.14;
  const k = (Math.min(w, h) * mark) / (mw + gap + dot);
  g.translate((w - (mw + gap + dot) * k) / 2, (h + mh * k) / 2);
  g.scale(k, k);
  g.fillStyle = '#1a1917';
  g.fillText('M', left, 0);
  g.fillStyle = '#b5462b';
  g.fillRect(mw + gap, -dot, dot, dot);
  return c.toDataURL('image/png').split(',')[1];
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const run = (js) => win.webContents.executeJavaScript(js);
  await run(`new FontFace('S', 'url(data:font/woff2;base64,${font})', { weight: '700' }).load().then((f) => { document.fonts.add(f); })`);
  const save = async (file, w, h, mark, bg) =>
    fs.writeFileSync(file, Buffer.from(await run(`(${draw})(${w},${h},${mark},${JSON.stringify(bg)})`), 'base64'));

  for (const [d, k] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const dir = path.join(res, `mipmap-${d}`);
    await save(path.join(dir, 'ic_launcher.png'), 48 * k, 48 * k, 0.72, 'square');
    await save(path.join(dir, 'ic_launcher_round.png'), 48 * k, 48 * k, 0.64, 'round');
    // 0.5 of the 108dp canvas keeps the mark inside the 66dp circle every launcher mask shows.
    await save(path.join(dir, 'ic_launcher_foreground.png'), 108 * k, 108 * k, 0.5, null);
  }
  for (const dir of fs.readdirSync(res)) {
    const file = path.join(res, dir, 'splash.png');
    if (!fs.existsSync(file)) continue;
    const head = fs.readFileSync(file); // PNG width and height sit at bytes 16 and 20
    await save(file, head.readUInt32BE(16), head.readUInt32BE(20), 0.3, 'square');
  }
  const store = path.join(__dirname, '../mobile/store');
  fs.mkdirSync(store, { recursive: true });
  await save(path.join(store, 'icon-512.png'), 512, 512, 0.64, 'square');
  app.quit();
});
