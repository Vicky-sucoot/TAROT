// 離線完整驗收：模擬全新 iPhone 安裝 → 顯示「已可離線使用」後立刻開飛航模式 → 關掉再重新開啟 → 使用全部功能
// 使用：先啟動靜態伺服器（python3 -m http.server 8123），再執行 node tests/offline.cjs
// 也可以對線上網站執行：BASE=https://vicky-sucoot.github.io/TAROT/ node tests/offline.cjs
const { chromium, devices } = require('playwright');
const fs = require('fs'); const path = require('path');
const BASE = process.env.BASE || 'http://localhost:8123/';
const OUT = process.env.SHOTS || path.join(__dirname, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  const failed = []; const errors = [];
  const watch = (p) => {
    p.on('requestfailed', (r) => failed.push(r.url() + ' (' + (r.failure() || {}).errorText + ')'));
    p.on('response', (r) => { if (r.status() >= 400) failed.push(r.url() + ' (HTTP ' + r.status() + ')'); });
    p.on('pageerror', (e) => errors.push(e.message));
  };

  console.log('【1. 連線時：第一次開啟與離線準備】');
  let page = await ctx.newPage(); watch(page);
  const t0 = Date.now();
  await page.goto(BASE);
  ok(await page.isVisible('#onboard'), '全新安裝時顯示第一次使用的導覽');
  await page.click('#ob-skip');
  await page.waitForFunction(() => document.getElementById('offline-text').textContent === '已可離線使用', null, { timeout: 180000 });
  ok(true, `顯示「已可離線使用」（約 ${Math.round((Date.now() - t0) / 1000)} 秒）`);
  const cache = await page.evaluate(async () => {
    const c = await caches.open('yuexia-' + PRECACHE.version);
    const hits = await Promise.all(PRECACHE.files.map((u) => c.match(u)));
    let bytes = 0;
    for (const h of hits) if (h) bytes += (await h.clone().arrayBuffer()).byteLength;
    return { total: PRECACHE.files.length, hit: hits.filter(Boolean).length, mb: (bytes / 1048576).toFixed(1), ctrl: !!navigator.serviceWorker.controller, ver: PRECACHE.version };
  });
  ok(cache.hit === cache.total, `全部 ${cache.total} 個檔案都在快取中（共 ${cache.mb} MB，版本 ${cache.ver}）`);
  ok(cache.ctrl, 'Service Worker 已接管頁面');
  // 連線時先存一筆紀錄，離線時再查看
  await page.evaluate(() => {
    const cards = [{ id: 'm16', rev: false }, { id: 'm17', rev: true }, { id: 'p05', rev: false }];
    window.STORE.add({ id: 'online1', ts: Date.now() - 86400000, spread: 'guide', option: 'love', category: 'love', question: '連線時的提問', cards, reading: window.READING.interpret({ spread: 'guide', option: 'love', cards }) });
  });
  await page.close();

  console.log('【2. 飛航模式：關閉後重新開啟】');
  await ctx.setOffline(true);
  page = await ctx.newPage(); watch(page);
  const start = new URL('./', BASE).href; // manifest 的 start_url
  await page.goto(start);
  const stillReady = await page.waitForFunction(() => document.getElementById('offline-text').textContent === '已可離線使用', null, { timeout: 30000 }).then(() => true, () => false);
  ok(await page.isVisible('.hero-title') && stillReady, '從主畫面網址重新開啟，首頁正常且仍顯示「已可離線使用」');
  ok(await page.isHidden('#onboard'), '導覽不會再次出現');
  for (const deep of ['#history', '#cards', '#settings', '#journal', '#stats', '#setup-flow']) {
    await page.goto(BASE + deep); await page.reload();
    const v = await page.evaluate(() => Array.from(document.querySelectorAll('.view')).find((x) => !x.hidden).id);
    ok(!!v && v !== 'view-home' || deep === '#home', `離線直接開啟 ${deep}（${v}）`);
  }
  const font = await page.evaluate(async () => { await document.fonts.load('700 30px "Yuexia Serif"', '月下占卜'); return document.fonts.check('700 30px "Yuexia Serif"', '月下占卜'); });
  ok(font, '思源宋體從快取載入');

  console.log('【3. 離線占卜：五種牌陣】');
  await page.goto(BASE);
  await page.click('#btn-daily');
  ok(await page.waitForSelector('.daily-name', { timeout: 5000 }).then(() => true, () => false), '今日指引');
  const spreads = [['guide', 'money', 3], ['relation', 'ambig', 3], ['choice', 'work', 3], ['flow', 'love', 5], ['single', 'general', 1]];
  for (const [s, o, n] of spreads) {
    await page.goto(BASE + '#setup-' + s);
    await page.waitForSelector('#view-setup:not([hidden])');
    await page.click(`[data-opt="${o}"]`);
    await page.click('#btn-shuffle');
    await page.waitForSelector('#pick-area:not([hidden])');
    if (s === 'guide') { await page.locator('.deck-card').nth(4).click(); await page.locator('.deck-card:not([hidden])').nth(9).click(); await page.locator('.deck-card:not([hidden])').nth(20).click(); }
    else { await page.click('#tab-quick'); await page.click('#btn-quick'); }
    await page.waitForFunction((n) => { const d = window.__YUEXIA__.draw; return d && d.picks.length === n && !d.busy; }, n);
    for (let i = 0; i < n; i++) await page.click(`[data-slot="${i}"]`);
    await page.waitForSelector('#reading:not([hidden])');
    const imgs = await page.$$eval('#slots img', (els) => els.every((e) => e.complete && e.naturalWidth > 0));
    await page.click('#btn-save');
    ok(imgs && await page.isDisabled('#btn-save'), `${s}：抽牌、翻牌、牌圖顯示、解讀、儲存`);
  }

  console.log('【4. 離線結果卡：三種配色 × 兩種尺寸，下載】');
  await page.click('#btn-preview');
  for (const fmt of ['portrait', 'square']) {
    await page.click(`[data-format="${fmt}"]`);
    for (const pal of ['wine', 'parchment', 'navy']) {
      await page.click(`[data-palette="${pal}"].palette-opt`);
      await page.waitForSelector(`#card-preview[data-palette="${pal}"][data-format="${fmt}"]`);
      await page.waitForFunction(() => !document.getElementById('btn-card-download').disabled);
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-card-download')]);
      const f = path.join(OUT, `off-${fmt}-${pal}.png`); await dl.saveAs(f);
      ok(fs.statSync(f).size > 80000, `${fmt}／${pal} 預覽與下載（${Math.round(fs.statSync(f).size / 1024)} KB）`);
    }
  }
  await page.click('#card-close');

  console.log('【5. 離線紀錄、篩選、搜尋、筆記、刪除與復原】');
  await page.goto(BASE + '#history');
  ok(await page.locator('.history-item').count() === 6, '歷史紀錄 6 筆（含連線時存的 1 筆）');
  await page.click('[data-filter="love"]');
  ok(await page.locator('.history-item').count() === 3, '篩選「感情」3 筆');
  await page.fill('#history-search', '連線時的提問');
  ok(await page.locator('.history-item').count() === 1, '搜尋');
  await page.locator('.history-item button').first().click();
  await page.waitForSelector('#rec-note');
  await page.fill('#rec-note', '離線寫的筆記'); await page.click('#rec-note-save');
  await page.click('#rec-delete'); await page.click('#confirm-ok');
  await page.waitForSelector('#toast-action'); await page.click('#toast-action');
  ok(await page.evaluate(() => window.STORE.get('online1').note.text === '離線寫的筆記'), '筆記、刪除後復原');

  console.log('【6. 離線圖鑑：78 張正位＋逆位、說明頁】');
  await page.goto(BASE + '#cards');
  await page.evaluate(async () => { for (const i of document.querySelectorAll('.gallery-item img')) { i.loading = 'eager'; } });
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.gallery-item img')).every((i) => i.complete), null, { timeout: 30000 });
  const gal = await page.$$eval('.gallery-item img', (els) => ({ n: els.length, ok: els.filter((e) => e.naturalWidth > 0).length }));
  ok(gal.n === 78 && gal.ok === 78, `圖鑑 78 張正位牌圖全部載入（${gal.ok}/${gal.n}）`);
  const rv = await page.evaluate(async () => {
    let good = 0;
    for (const c of window.TAROT.CARDS) { const im = new Image(); im.src = c.imgRv; try { await im.decode(); if (im.naturalWidth) good++; } catch (e) {} }
    return good;
  });
  ok(rv === 78, `78 張逆位牌圖全部可從快取讀取（${rv}/78）`);
  await page.goto(new URL('docs/credits.html', BASE).href);
  await page.waitForSelector('.card');
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.card img')).every((i) => i.complete), null, { timeout: 30000 });
  const cr = await page.$$eval('.card img', (els) => els.filter((e) => e.naturalWidth > 0).length);
  ok(cr === 78, `牌義參考頁離線開啟，78 張牌圖都顯示`);

  console.log('【7. 離線設定：主題、逆位、統計、月曆、備份】');
  await page.goto(BASE + '#settings');
  await page.click('[data-set-theme="light"]');
  ok(await page.getAttribute('html', 'data-theme') === 'light', '切換淺色主題');
  await page.click('[data-set-theme="dark"]');
  await page.click('[data-set-rev="0"]'); await page.click('[data-set-rev="1"]');
  const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const bkf = path.join(OUT, 'off-backup.json'); await bk.saveAs(bkf);
  const data = JSON.parse(fs.readFileSync(bkf, 'utf8'));
  ok(data.records.length === 6 && Object.keys(data.dailyLog).length >= 1, '離線匯出備份（6 筆紀錄＋今日指引）');
  await page.goto(BASE + '#stats');
  ok(/6/.test(await page.textContent('#stat-total')), '統計頁');
  await page.goto(BASE + '#journal');
  ok(await page.locator('.jc-has').count() >= 1, '今日指引月曆');

  console.log('【8. 回到連線】');
  await ctx.setOffline(false);
  await page.goto(BASE); await page.reload();
  await page.waitForFunction(() => document.getElementById('offline-text').textContent === '已可離線使用', null, { timeout: 60000 });
  ok(await page.evaluate(() => window.STORE.list('all').length) === 6, '恢復連線後紀錄都還在');

  const realFails = failed.filter((u) => !/og-image|favicon/.test(u));
  ok(realFails.length === 0, '離線期間沒有任何資源載入失敗' + (realFails.length ? '：\n    ' + realFails.slice(0, 15).join('\n    ') : ''));
  ok(errors.length === 0, '沒有 JavaScript 錯誤' + (errors.length ? '：' + errors.join(' | ') : ''));
  await browser.close();
  console.log(`\n結果：${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
