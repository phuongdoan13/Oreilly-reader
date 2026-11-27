// Loads the unpacked extension in Playwright's Chromium and drives it against the fixture.
// No real network: every request is intercepted and host names do not resolve.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { BOOK, page: fixture } = require('./fixture');

const EXTENSION = path.resolve(__dirname, '..', 'extension');
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
const ORIGIN = 'https://learning.oreilly.com';
const url = (c, variant) => ORIGIN + BOOK + 'ch0' + c + '.html' + (variant ? '?variant=' + variant : '');
// Chrome derives an unpacked extension's id from its folder path.
const id = [...crypto.createHash('sha256').update(EXTENSION).digest('hex').slice(0, 32)]
  .map((h) => String.fromCharCode(97 + parseInt(h, 16))).join('');

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log('ok   ' + name);
  } catch (error) {
    results.push(false);
    console.log('FAIL ' + name + '\n     ' + String(error.message).split('\n').slice(0, 12).join('\n     '));
  }
}
const settle = (page, ms = 450) => page.waitForTimeout(ms);

const state = (page) => page.evaluate(() => {
  const t = document.querySelector('[data-orx-target]');
  const style = t && getComputedStyle(t);
  const px = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  const box = t?.getBoundingClientRect();
  return {
    spread: document.documentElement.hasAttribute('data-orx-spread'),
    black: document.documentElement.hasAttribute('data-orx-black'),
    cols: style?.columnCount,
    counter: document.querySelector('#orx-ui')?.shadowRoot.querySelector('.counter').textContent,
    h: px('--orx-h'), top: box?.top, left: box?.left, width: box?.width, height: box?.height,
    vw: innerWidth, vh: innerHeight, scrollY, path: location.pathname,
  };
});
const counter = async (page) => {
  const [, now, total] = (await state(page)).counter.match(/(\d+) of (\d+)/);
  return { now: +now, total: +total };
};
async function press(page, key, ms = 120) {
  await page.keyboard.press(key);
  await settle(page, ms);
}

// Walk every spread by key and record which pieces of the chapter were fully on screen.
async function walk(page) {
  const { total } = await counter(page);
  const seen = new Set();
  const problems = [];
  let rowTop = null;
  for (let n = 1; n <= total; n++) {
    const info = await page.evaluate(() => {
      const t = document.querySelector('[data-orx-target]');
      const box = t.getBoundingClientRect();
      const root = getComputedStyle(document.documentElement);
      const h = parseFloat(root.getPropertyValue('--orx-h'));
      const stride = innerHeight;
      const firstRowTop = ((box.top % stride) + stride) % stride;
      const bottom = firstRowTop + h;
      const columnRight = (r) => (r.left < box.left + box.width / 2 && getComputedStyle(t).columnCount === '2' ? box.left + box.width / 2 : box.right);
      const visible = [];
      const spill = [];
      const range = document.createRange();
      const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      let index = 0;
      const check = (key, r) => {
        if (r.bottom <= 0 || r.top >= innerHeight || r.width === 0) return;
        // line boxes may poke a couple of pixels past the glyph area
        if (r.top >= firstRowTop - 3 && r.bottom <= bottom + 3 && r.left >= -1 && r.right <= innerWidth + 1) visible.push(key);
        else spill.push(key + ' ' + Math.round(r.top) + '..' + Math.round(r.bottom));
        if (r.right > columnRight(r) + 2) spill.push(key + ' crosses its column');
      };
      for (let node; (node = walker.nextNode()); index++) {
        if (!node.nodeValue.trim()) continue;
        range.selectNodeContents(node);
        [...range.getClientRects()].forEach((r, i) => check('t' + index + ':' + i, r));
      }
      t.querySelectorAll('img').forEach((img, i) => check('img' + i, img.getBoundingClientRect()));
      const all = [];
      const w2 = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      for (let node, k = 0; (node = w2.nextNode()); k++) {
        if (!node.nodeValue.trim()) continue;
        range.selectNodeContents(node);
        [...range.getClientRects()].forEach((r, i) => { if (r.width) all.push('t' + k + ':' + i); });
      }
      t.querySelectorAll('img').forEach((img, i) => all.push('img' + i));
      return { visible, spill, all, firstRowTop };
    });
    rowTop ??= info.firstRowTop;
    if (Math.abs(info.firstRowTop - rowTop) > 1) problems.push('drift at ' + n + ': ' + info.firstRowTop + ' vs ' + rowTop);
    if (info.spill.length) problems.push('spread ' + n + ' clipped: ' + info.spill.slice(0, 4).join(' | '));
    info.visible.forEach((k) => seen.add(k));
    assert.equal((await counter(page)).now, n, 'counter');
    if (n === total) {
      const missing = info.all.filter((k) => !seen.has(k));
      if (missing.length) problems.push(missing.length + ' pieces never visible: ' + missing.slice(0, 5).join(', '));
    } else await press(page, ['ArrowRight', 'PageDown', 'Space'][n % 3]);
  }
  return { total, problems, pieces: seen.size };
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'orx-profile-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: ['--disable-extensions-except=' + EXTENSION, '--load-extension=' + EXTENSION,
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'],
  });
  const blocked = [];
  await context.route(/^https?:/, (route) => {
    const u = new URL(route.request().url());
    if (u.origin === ORIGIN && u.pathname === '/u/acct-0000-invented/') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Invented account</title><p>Invented.</p>' });
    }
    const match = u.origin === ORIGIN && u.pathname.match(/ch0([123])\.html$/);
    if (!match) { blocked.push(u.href); return route.abort(); }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture(+match[1], u.searchParams.get('variant') || 'reader') });
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));  const popup = await context.newPage();
  popup.on('pageerror', (e) => errors.push(e.message));
  await popup.goto('chrome-extension://' + id + '/popup.html');
  const set = async (values) => { await popup.evaluate((v) => chrome.storage.local.set(v), values); await page.bringToFront(); await settle(page); };
  const fresh = async (c = 1, variant) => { await page.goto(url(c, variant)); await settle(page); };
  const snapshot = () => page.evaluate(() => ({
    html: document.documentElement.outerHTML,
    styles: [...document.querySelectorAll('#sbo-rt-content, #sbo-rt-content p, pre, table, #content-panel, body, html')]
      .map((e) => { const s = getComputedStyle(e); return [s.color, s.backgroundColor, s.width, s.height, s.overflow, s.columnCount].join(); }),
  }));
  await page.bringToFront();
  await fresh();
  const original = await snapshot();
  await page.screenshot({ path: SHOTS + '/1-original.png' });

  await check('both modes off: page untouched', async () => {
    assert.equal(await page.locator('[data-orx-target], #orx-ui, #orx-vars').count(), 0);
  });

  await check('Option+Shift+K gives true black, without the spread', async () => {
    await press(page, 'Alt+Shift+KeyK', 400);
    const c = await page.evaluate(() => {
      const of = (s) => { const x = getComputedStyle(document.querySelector(s)); return x.color + ' on ' + x.backgroundColor; };
      return ['html', 'body', '#content-panel', '#sbo-rt-content', '#sbo-rt-content h1', '#sbo-rt-content p', 'pre', 'footer.legal', '#orm-global-site-header', '[data-type=note]', '.bottomBar'].map((s) => s + ' | ' + of(s));
    });
    for (const line of c.slice(0, 4)) assert.match(line, /on rgb\(0, 0, 0\)$/, line);
    assert.match(c[4], /rgb\(240, 240, 240\) on rgba\(0, 0, 0, 0\)/);
    assert.match(c[5], /rgb\(214, 214, 214\)/);
    assert.match(c[6], /on rgb\(14, 14, 14\)/);
    assert.match(c[7], /on rgb\(0, 0, 0\)/);
    assert.match(c[8], /on rgb\(0, 0, 0\)/);
    assert.match(c[9], /rgb\(214, 214, 214\) on rgba\(0, 0, 0, 0\)/);
    assert.match(c[10], /on rgb\(0, 0, 0\)/);
    assert.equal((await state(page)).spread, false);
    await page.screenshot({ path: SHOTS + '/2-black-only.png' });
  });

  await check('Option+Shift+P adds two columns independently', async () => {
    await press(page, 'Alt+Shift+KeyP', 500);
    const s = await state(page);
    assert.deepEqual([s.black, s.spread, s.cols], [true, true, '2']);
    assert.ok(s.left >= 0 && s.left + s.width <= s.vw, 'fits horizontally');
    assert.ok(s.top >= 56, 'below the fixed header: ' + s.top);
    assert.ok(s.top + s.h <= s.vh - 40, 'above the bottom bar');
    assert.match(s.counter, /^Spread 1 of \d+$/);
    const lefts = await page.evaluate(() => [...new Set([...document.querySelectorAll('#sbo-rt-content p')]
      .flatMap((p) => [...p.getClientRects()]).filter((r) => r.top >= 0 && r.top < innerHeight).map((r) => Math.round(r.left)))]);
    assert.equal(lefts.length, 2, 'text in two columns: ' + lefts);
    await page.screenshot({ path: SHOTS + '/3-black-spread.png' });
  });

  await check('every line and image is reachable, nothing clipped, no drift (1440x900)', async () => {
    const r = await walk(page);
    assert.deepEqual(r.problems, []);
    assert.ok(r.total > 5 && r.pieces > 300, JSON.stringify(r));
    console.log('     ' + r.total + ' spreads, ' + r.pieces + ' text lines and images checked');
  });

  await check('no drift after many turns both ways; Shift+Space and PageUp go back', async () => {
    await fresh();
    const start = (await state(page)).top;
    const { total } = await counter(page);
    for (let i = 0; i < 40; i++) {
      await press(page, i % 8 < 5 ? 'ArrowRight' : ['ArrowLeft', 'PageUp', 'Shift+Space'][i % 3], 30);
      const s = await state(page);
      const now = (await counter(page)).now;
      assert.ok(Math.abs(s.top - (start - (now - 1) * s.vh)) <= 1, 'turn ' + i + ': ' + s.top);
      if (now === total) break;
    }
    assert.equal(await page.evaluate(() => window.siteArrowKeys), 0, 'site arrow handler must not also fire');
  });

  await check('screenshots of code, table, figure spreads', async () => {
    await fresh();
    for (const [name, selector] of [['code', 'pre'], ['table', 'table'], ['figure', 'figure']]) {
      await page.evaluate((sel) => {
        const t = document.querySelector('[data-orx-target]');
        const el = document.querySelector(sel);
        const offset = el.getClientRects()[0].top - t.getBoundingClientRect().top;
        scrollTo(0, scrollY + t.getBoundingClientRect().top - (56 + 36) + Math.floor(offset / innerHeight) * innerHeight);
      }, selector);
      await settle(page, 300);
      await page.screenshot({ path: SHOTS + '/4-' + name + '.png' });
    }
  });

  await check('free scrolling settles on a whole spread; footer stays reachable', async () => {
    await fresh();
    const start = (await state(page)).top;
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 120);
    await settle(page, 700);
    let s = await state(page);
    assert.ok(Math.abs(s.top - (start - s.vh)) <= 1, 'one wheel notch -> next spread: ' + s.top);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await settle(page, 500);
    const visible = await page.locator('footer.legal').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; });
    assert.ok(visible, 'copyright footer visible at the end');
  });

  await check('keys are ignored while typing', async () => {
    await fresh();
    await page.focus('#search');
    for (const key of ['ArrowRight', 'Space', 'PageDown', 'Alt+Shift+KeyP']) await press(page, key, 60);
    const s = await state(page);
    assert.equal(s.spread, true);
    assert.equal((await counter(page)).now, 1);
    await page.locator('#search').blur();
  });

  await check('on-screen buttons turn pages; in-page link opens the right spread', async () => {
    await fresh();
    await page.locator('#orx-ui .next').click();
    await settle(page, 200);
    assert.equal((await counter(page)).now, 2);
    await page.locator('#orx-ui .prev').click();
    await settle(page, 200);
    assert.equal((await counter(page)).now, 1);
    await page.evaluate(() => document.querySelector('.jump').click());
    await settle(page, 500);
    const r = await page.locator('#part-36').evaluate((e) => e.getBoundingClientRect().toJSON());
    assert.ok(r.top >= 56 && r.bottom <= 860, JSON.stringify(r));
  });

  await check('resize keeps the reading position', async () => {
    await fresh();
    for (let i = 0; i < 5; i++) await press(page, 'ArrowRight');
    const first = await page.evaluate(() => {
      const p = [...document.querySelectorAll('#sbo-rt-content p[data-p]')].find((e) => { const r = e.getClientRects()[0]; return r.top >= 90 && r.top < innerHeight - 80; });
      p.id = 'probe';
      return p.dataset.p;
    });
    await page.setViewportSize({ width: 1200, height: 760 });
    await settle(page, 700);
    let r = await page.evaluate(() => [...document.querySelector('#probe').getClientRects()].map((x) => x.top));
    assert.ok(r.some((t) => t > -760 && t < 1520), 'paragraph ' + first + ' within one spread: ' + r);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page, 700);
    r = await page.evaluate(() => [...document.querySelector('#probe').getClientRects()].map((x) => x.top));
    assert.ok(r.some((t) => t > -900 && t < 900), 'after growing back: ' + r);
  });

  await check('narrow window falls back to one page, still complete', async () => {
    await page.setViewportSize({ width: 700, height: 800 });
    await fresh();
    const s = await state(page);
    assert.equal(s.cols, '1');
    assert.match(s.counter, /^Page 1 of \d+$/);
    assert.ok(s.left >= 0 && s.left + s.width <= s.vw);
    await page.screenshot({ path: SHOTS + '/5-narrow.png' });
    const r = await walk(page);
    assert.deepEqual(r.problems, []);
    console.log('     ' + r.total + ' pages, ' + r.pieces + ' text lines and images checked');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check('chapter boundaries: next, then previous opens at the last spread (SPA)', async () => {
    await fresh();
    await press(page, 'ArrowLeft', 500);
    assert.equal(await page.evaluate(() => window.chapterClicks), 0, 'first chapter has no previous');
    const { total } = await counter(page);
    for (let i = 1; i < total; i++) await press(page, 'ArrowRight', 40);
    assert.equal(await page.evaluate(() => window.chapterClicks), 0, 'no early chapter change');
    await page.evaluate(() => { window.sameDocument = true; });
    await press(page, 'ArrowRight', 1200);
    assert.ok((await state(page)).path.endsWith('ch02.html'));
    assert.equal((await counter(page)).now, 1);
    assert.equal(await page.evaluate(() => window.sameDocument), true);
    assert.equal((await state(page)).cols, '2');
    await press(page, 'ArrowLeft', 1200);
    assert.ok((await state(page)).path.endsWith('ch01.html'));
    const back = await counter(page);
    assert.equal(back.now, back.total, JSON.stringify(back));
    assert.equal(back.total, total);
    assert.equal(await page.evaluate(() => window.chapterClicks), 2);
  });

  await check('a held key stops at the chapter end', async () => {
    await fresh(3);
    for (let i = 0; i < 12; i++) { await page.keyboard.down('ArrowRight'); await settle(page, 40); }
    await page.keyboard.up('ArrowRight');
    await fresh(2);
    for (let i = 0; i < 40; i++) await page.keyboard.down('ArrowRight');
    await page.keyboard.up('ArrowRight');
    await settle(page, 500);
    assert.equal(await page.evaluate(() => window.chapterClicks), 0);
    const c = await counter(page);
    assert.equal(c.now, c.total);
  });

  await check('chapters also work with full page loads', async () => {
    await fresh(2, 'full');
    // fixture links drop the query, so the next load is the normal variant: a real navigation
    await press(page, 'ArrowLeft', 1500);
    assert.ok((await state(page)).path.endsWith('ch01.html'));
    const c = await counter(page);
    assert.equal(c.now, c.total, JSON.stringify(c));
  });

  await check('toggling the spread mid-chapter keeps the reading position', async () => {
    await fresh();
    await press(page, 'Alt+Shift+KeyP', 400);
    await page.evaluate(() => document.querySelector('[data-p="30"]').scrollIntoView({ block: 'start' }));
    await settle(page);
    await press(page, 'Alt+Shift+KeyP', 700);
    const onScreen = () => page.locator('[data-p="30"]').evaluate((e) => [...e.getClientRects()].some((r) => r.top >= 0 && r.top < innerHeight));
    const where = () => page.evaluate(() => JSON.stringify({ y: scrollY, panel: document.querySelector('#content-panel').scrollTop, spread: document.documentElement.hasAttribute('data-orx-spread'), r: [...document.querySelector('[data-p="30"]').getClientRects()].map((r) => [r.left, r.top]), c: document.querySelector('#orx-ui')?.shadowRoot.textContent.slice(-20) }));
    assert.ok(await onScreen(), 'after turning on ' + await where());
    await press(page, 'Alt+Shift+KeyP', 700);
    assert.ok(await onScreen(), 'after turning off');
    await press(page, 'Alt+Shift+KeyP', 700);
  });

  await check('turning both off restores the original page exactly', async () => {
    await fresh();
    for (let i = 0; i < 3; i++) await press(page, 'ArrowRight');
    await press(page, 'Alt+Shift+KeyP', 400);
    await press(page, 'Alt+Shift+KeyK', 400);
    assert.equal(await page.locator('#orx-ui, #orx-vars').count(), 0);
    await page.evaluate(() => { document.querySelector('#content-panel').scrollTop = 0; scrollTo(0, 0); });
    const now = await snapshot();
    assert.equal(now.html, original.html);
    assert.deepEqual(now.styles, original.styles);
    await page.screenshot({ path: SHOTS + '/6-restored.png' });
  });

  await check('settings persist across reload; spread works without black', async () => {
    await set({ black: false, spread: true });
    await page.reload();
    await settle(page);
    const s = await state(page);
    assert.deepEqual([s.black, s.spread, s.cols], [false, true, '2']);
    await page.screenshot({ path: SHOTS + '/7-spread-light.png' });
    await set({ black: true });
  });

  await check('unknown markup: content heuristic finds the chapter', async () => {
    await fresh(1, 'plain');
    const s = await state(page);
    assert.equal(s.cols, '2');
    assert.equal(await page.locator('[data-orx-target]').getAttribute('class'), 'wrapper-b');
  });

  await check('no reader content: nothing happens', async () => {
    await fresh(1, 'empty');
    for (const key of ['ArrowRight', 'Space']) await press(page, key);
    assert.equal(await page.locator('[data-orx-target], [data-orx-anc], #orx-ui, #orx-vars, html[data-orx-black], html[data-orx-spread]').count(), 0);
    assert.equal(await page.evaluate(() => window.siteArrowKeys), 1, 'keys still reach the site');
  });

  await check('popup toggles settings and diagnostics hold structure only', async () => {
    await set({ black: false, spread: false });
    await page.goto(url(1) + '?secret=query-value#secret-hash');
    await popup.bringToFront();
    await popup.locator('#black').check();
    await popup.locator('#spread').check();
    await page.bringToFront();
    await settle(page);
    assert.deepEqual([(await state(page)).black, (await state(page)).spread], [true, true]);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await popup.bringToFront();
    // In a real popup the active tab is the book; here the popup is itself a tab.
    await popup.evaluate(async () => {
      for (const tab of await chrome.tabs.query({})) {
        try {
          await chrome.tabs.sendMessage(tab.id, { type: 'orx-diagnostics' });
          chrome.tabs.query = async () => [tab];
          return;
        } catch { /* not the book tab */ }
      }
    });
    await popup.locator('#diag').click();
    await popup.waitForFunction(() => document.querySelector('#out').value.length > 0);
    const text = await popup.locator('#out').inputValue();
    const data = JSON.parse(text);
    assert.equal(data.matchedBy, '#sbo-rt-content');
    assert.equal(data.path, BOOK + 'ch01.html');
    for (const word of ['lantern', 'harbor', 'Invented chapter', 'invented-heading-words', 'Copyright notice', 'secret', 'query-value', 'Next chapter', 'highlighted phrase', 'tall invented', 'line_1']) {
      assert.ok(!text.includes(word), 'diagnostics leak: ' + word);
    }
    fs.writeFileSync(SHOTS + '/diagnostics-sample.json', text);
    await popup.setViewportSize({ width: 294, height: 420 });
    await popup.screenshot({ path: SHOTS + '/8-popup.png' });
  });

  // ---------- regressions ----------

  const turns = async (n) => { for (let i = 0; i < n; i++) await press(page, 'ArrowRight', 60); };
  const toLast = async () => { const { now, total } = await counter(page); for (let i = now; i < total; i++) await press(page, 'ArrowRight', 60); await settle(page, 200); };
  // Insert invented markup before the chapter's last paragraph (or first, with atStart).
  const inject = async (html, atStart = false) => {
    await page.evaluate(([h, start]) => {
      const t = document.querySelector('#sbo-rt-content');
      const holder = document.createElement('div');
      holder.innerHTML = h;
      const before = start ? t.children[1] : t.lastElementChild;
      while (holder.firstChild) t.insertBefore(holder.firstChild, before);
    }, [html, atStart]);
    await settle(page);
  };
  const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  // Contrast of an element's text against the first opaque background behind it.
  const contrast = (selector) => page.locator(selector).first().evaluate((el) => {
    const parse = (v) => v.match(/[\d.]+/g).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map((c) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    let bg = [255, 255, 255];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if ((c[3] ?? 1) > 0.5) { bg = c; break; }
    }
    const [a, b] = [lum(parse(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
  const styleOf = (selector, props, pseudo) => page.locator(selector).first()
    .evaluate((el, [names, ps]) => names.map((n) => getComputedStyle(el, ps)[n]), [props, pseudo || null]);
  const diagnostics = () => popup.evaluate(async () => {
    for (const tab of await chrome.tabs.query({})) {
      try { return await chrome.tabs.sendMessage(tab.id, { type: 'orx-diagnostics' }); } catch { /* not the book tab */ }
    }
  });
  await set({ black: true, spread: true });

  await check('a DOM change does not move the reader when a height-limited box is present', async () => {
    await fresh(3);
    await inject('<div style="overflow:auto;max-height:200px"><pre>' + lines(600, (i) => 'row_' + i + '\n') + '</pre></div>');
    await toLast();
    const before = [(await counter(page)).now, (await state(page)).scrollY];
    assert.ok(before[0] > 3, 'long enough: ' + before);
    await page.evaluate(() => document.querySelector('[data-p="2"]').append(document.createElement('span')));
    await settle(page, 600);
    assert.deepEqual([(await counter(page)).now, (await state(page)).scrollY], before);
  });

  await check('long unbreakable text stays inside its column', async () => {
    await fresh(3);
    await inject('<p class="x">https://invented.example/' + 'a'.repeat(200) + '</p><p><code class="x" style="white-space:nowrap">' +
      'run --invented-flag '.repeat(12) + '</code></p><ul><li class="x">' + 'z'.repeat(130) + '</li></ul>', true);
    const widest = await page.evaluate(() => {
      const column = (document.querySelector('[data-orx-target]').getBoundingClientRect().width - 64) / 2;
      return Math.max(...[...document.querySelectorAll('.x')].flatMap((e) => {
        const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map((x) => x.width - column);
      }));
    });
    assert.ok(widest <= 2, 'overflows by ' + widest);
  });

  await check('nowrap inside table cells does not spill into the next cell', async () => {
    await fresh(3);
    await inject('<table>' + lines(20, () => '<tr>' + lines(6, (n) => '<td><span style="white-space:nowrap">invented value number in column ' + n + '</span></td>') + '</tr>') + '</table>', true);
    const spills = await page.evaluate(() => [...document.querySelectorAll('td span')].filter((s) => {
      const right = s.parentElement.getBoundingClientRect().right;
      return [...s.getClientRects()].some((r) => r.right > right + 2);
    }).length);
    assert.equal(spills, 0);
  });

  await check('fixed-height boxes and tall inline-blocks are opened up', async () => {
    await fresh(3);
    await inject('<div id="fixed" style="height:200px">' + lines(8, (i) => '<p>' + 'invented words here '.repeat(12) + i + '</p>') + '</div>' +
      '<div id="ib" style="display:inline-block;width:100%"><span>' + 'invented words here '.repeat(300) + '</span></div>', true);
    assert.notEqual((await styleOf('#fixed', ['height']))[0], '200px');
    assert.equal((await styleOf('#ib', ['display']))[0], 'block');
  });

  await check('slow chapter swap: input while loading does not lose the intended page', async () => {
    await fresh(2);
    await page.evaluate(() => { window.swapDelay = 2500; });
    await press(page, 'ArrowLeft', 500);
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 2);
    await settle(page, 3000);
    assert.ok((await state(page)).path.endsWith('ch01.html'));
    let c = await counter(page);
    assert.equal(c.now, c.total, 'previous chapter opens at its end ' + JSON.stringify(c));
    await page.evaluate(() => { window.swapDelay = 2500; });
    await press(page, 'ArrowRight', 500);
    await press(page, 'ArrowRight', 3000);
    assert.ok((await state(page)).path.endsWith('ch02.html'));
    assert.equal((await counter(page)).now, 1, 'next chapter opens at its start');
    await press(page, 'ArrowRight');
    assert.equal((await counter(page)).now, 2, 'paging works again');
  });

  await check('paging keys are left to modals, widgets and sidebars', async () => {
    await fresh();
    const cases = [
      ['native dialog', '<dialog id="w"><button>ok</button></dialog>', 'dialog', 'ArrowRight'],
      ['aria-modal, focus on body', '<div id="w" role="dialog" aria-modal="true" style="position:fixed;inset:100px">modal</div>', null, 'ArrowRight'],
      ['alertdialog', '<div id="w" role="alertdialog" style="position:fixed;inset:100px">alert</div>', null, 'ArrowRight'],
      ['radio', '<div id="w" role="radiogroup"><span role="radio" tabindex="0">r</span></div>', '[role=radio]', 'ArrowRight'],
      ['tab', '<div id="w" role="tablist"><span role="tab" tabindex="0">t</span></div>', '[role=tab]', 'ArrowRight'],
      ['sidebar link', '<aside id="w" style="position:fixed;left:0;top:60px;height:200px;overflow:auto"><a href="#x">entry</a><div style="height:900px"></div></aside>', '#w a', 'PageDown'],
      ['scrollable panel', '<div id="w" style="position:fixed;left:0;top:60px;height:200px;overflow:auto"><span tabindex="0">p</span><div style="height:900px"></div></div>', '#w span', 'PageDown'],
    ];
    const taken = [];
    for (const [name, html, focus, key] of cases) {
      await fresh();
      await page.evaluate(([h, f]) => {
        document.body.insertAdjacentHTML('beforeend', h);
        const w = document.querySelector('#w');
        if (w.tagName === 'DIALOG') w.showModal();
        document.activeElement.blur();
        if (f) document.querySelector(f === 'dialog' ? '#w button' : f).focus({ preventScroll: true });
      }, [html, focus]);
      await settle(page, 200);
      assert.equal((await counter(page)).now, 1, name + ' setup');
      await press(page, key);
      if ((await counter(page)).now !== 1) taken.push(name);
    }
    assert.deepEqual(taken, []);
    await fresh();
    await press(page, 'ArrowRight');
    assert.equal((await counter(page)).now, 2);
  });

  await check('turning the spread off with the black theme off keeps the reading position', async () => {
    await set({ black: false });
    await fresh();
    await turns(6);
    const p = await page.evaluate(() => [...document.querySelectorAll('#sbo-rt-content p[data-p]')]
      .find((e) => { const r = e.getClientRects()[0]; return r.left >= 0 && r.top >= 90 && r.top < innerHeight - 120; }).dataset.p);
    await press(page, 'Alt+Shift+KeyP', 700);
    const rects = await page.locator('[data-p="' + p + '"]').evaluate((e) => [...e.getClientRects()].map((r) => [r.top, r.bottom]));
    await set({ black: true, spread: true });
    assert.ok(rects.some(([top, bottom]) => bottom > 0 && top < 900), 'paragraph ' + p + ' off screen: ' + rects);
  });

  await check('a sidebar opened by a class change re-fits the spread', async () => {
    await fresh();
    await page.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style>#content-panel.side{padding-left:420px}</style>'));
    await settle(page);
    await page.evaluate(() => document.querySelector('#content-panel').classList.add('side'));
    await settle(page, 900);
    const s = await state(page);
    assert.ok(s.left >= 420 && s.left + s.width <= s.vw, 'spread at ' + s.left + '..' + (s.left + s.width));
  });

  await check('a re-render that briefly empties the chapter keeps the spread', async () => {
    await fresh();
    await turns(6);
    await page.evaluate(() => {
      const t = document.querySelector('#sbo-rt-content');
      const html = t.innerHTML;
      t.innerHTML = '';
      setTimeout(() => { t.innerHTML = html; }, 400);
    });
    await settle(page, 1500);
    assert.equal((await counter(page)).now, 7);
    await press(page, 'ArrowRight');
    assert.equal((await counter(page)).now, 8);
  });

  await check('text heuristic keeps the title and intro with a dominant section', async () => {
    await fresh(1, 'sections');
    assert.equal(await page.locator('[data-orx-target]').getAttribute('class'), 'wrapper-b');
  });

  await check('black theme: text and popups outside the chapter stay readable', async () => {
    await fresh();
    await page.evaluate(() => {
      document.querySelector('#book-content').insertAdjacentHTML('afterend', '<div id="copyright" style="color:#333">Invented copyright line</div>' +
        '<div style="background:#fff"><span id="drawer">Invented drawer entry</span></div>');
      document.querySelector('#orm-global-site-header').insertAdjacentHTML('beforeend',
        '<button id="hb" style="background:#fff">Invented</button><div style="background:#fff"><span id="hd">Invented</span></div>');
      document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;top:100px;left:100px;background:white"><span id="portal">Invented menu</span></div>');
    });
    await settle(page);
    const low = [];
    for (const id of ['#copyright', '#drawer', '#hb', '#hd', '#portal']) {
      const c = await contrast(id);
      if (c < 4.5) low.push(id + ' ' + c.toFixed(2));
    }
    assert.deepEqual(low, []);
    await press(page, 'Alt+Shift+KeyK', 400);
    assert.equal(await page.locator('[data-orx-dark], [data-orx-light]').count(), 0, 'marks removed');
    assert.equal((await styleOf('#copyright', ['color']))[0], 'rgb(51, 51, 51)');
    await press(page, 'Alt+Shift+KeyK', 400);
  });

  await check('black theme: colour swatches and progress fills keep their colour', async () => {
    await fresh();
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
      '<div style="position:fixed;top:100px;left:100px;background:white"><button id="sw" style="background:rgb(255, 230, 0);width:20px;height:20px"></button>' +
      '<div id="fill" style="background:rgb(40, 180, 80);width:80px;height:8px"></div></div>'));
    await settle(page);
    assert.equal((await styleOf('#sw', ['backgroundColor']))[0], 'rgb(255, 230, 0)');
    assert.equal((await styleOf('#fill', ['backgroundColor']))[0], 'rgb(40, 180, 80)');
  });

  await check('black theme: content SVGs get a light backing and dark ink; icons do not', async () => {
    await fresh(3);
    await inject('<div><svg id="s1" width="200" height="100"><path d="M0 0L200 100" stroke="black"/></svg></div>' +
      '<figure><svg id="s2" width="200" height="100"><path d="M0 0L200 100" stroke="currentColor"/></svg></figure>' +
      '<p>icon <svg id="s3" width="16" height="16"><path d="M0 0L16 16" stroke="currentColor"/></svg></p>' +
      '<object id="o1" width="200" height="100"></object>', true);
    for (const id of ['#s1', '#s2']) assert.deepEqual(await styleOf(id, ['backgroundColor', 'color']), ['rgb(221, 221, 221)', 'rgb(17, 17, 17)'], id);
    assert.deepEqual(await styleOf('#s3', ['backgroundColor', 'color']), ['rgba(0, 0, 0, 0)', 'rgb(214, 214, 214)']);
    assert.equal((await styleOf('#o1', ['backgroundColor']))[0], 'rgb(221, 221, 221)');
  });

  await check('black theme: highlights are readable; annotation wrappers are not exempt', async () => {
    await fresh(3);
    await inject('<div class="x-enhancedAnnotatable" id="wrap" style="background:#fff"><p><span id="hl" class="annotator-hl" style="background:#ffe96b">invented highlight</span></p></div>', true);
    assert.equal((await styleOf('#wrap', ['backgroundColor']))[0], 'rgba(0, 0, 0, 0)');
    assert.ok(await contrast('#hl') >= 4.5, 'contrast ' + await contrast('#hl'));
    assert.notEqual((await styleOf('#hl', ['backgroundColor']))[0], 'rgba(0, 0, 0, 0)');
  });

  await check('black theme: callouts, pseudo labels, background diagrams, code colours, table borders', async () => {
    await fresh(3);
    await page.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style>.lbl::before{content:"Label ";color:#111}</style>'));
    await inject('<div data-type="warning" id="warn"><p>invented warning</p></div><p class="lbl">text</p>' +
      '<div id="bgimg" style="width:200px;height:100px;background-image:url(data:image/gif;base64,R0lGODlhAQABAAAAACw=)"></div>' +
      '<pre><span class="k" id="kw">def</span> <span class="s" id="str">"x"</span></pre><table><tr><td id="cell">a</td></tr></table>', true);
    assert.deepEqual(await styleOf('#warn', ['borderLeftStyle', 'borderLeftWidth']), ['solid', '3px']);
    assert.equal((await styleOf('.lbl', ['color'], '::before'))[0], 'rgb(214, 214, 214)');
    const [image, backing] = await styleOf('#bgimg', ['backgroundImage', 'backgroundColor']);
    assert.match(image, /url/);
    assert.equal(backing, 'rgb(221, 221, 221)');
    const colours = [(await styleOf('#kw', ['color']))[0], (await styleOf('#str', ['color']))[0], 'rgb(214, 214, 214)'];
    assert.equal(new Set(colours).size, 3, colours.join());
    assert.equal((await styleOf('#cell', ['borderTopColor']))[0], 'rgb(92, 92, 92)');
  });

  await check('black theme is applied before a late chapter mounts, and given up without one', async () => {
    await page.goto(url(1, 'late'));
    await settle(page, 500);
    assert.equal((await styleOf('#content-panel', ['backgroundColor']))[0], 'rgb(0, 0, 0)');
    await settle(page, 1800);
    assert.deepEqual([(await state(page)).black, await page.locator('html[data-orx-early]').count()], [true, 0]);
    await fresh(1, 'empty');
    await settle(page, 5200);
    assert.equal((await styleOf('#content-panel', ['backgroundColor']))[0], 'rgb(255, 255, 255)');
  });

  await check('diagnostics never include ids built from heading words', async () => {
    for (const variant of ['sections', 'bare']) {
      await fresh(1, variant);
      const text = await diagnostics();
      for (const word of ['uprising', 'zebras', 'secret-heading']) assert.ok(!text.includes(word), variant + ' leaks ' + word);
    }
    await fresh();
    assert.match(await diagnostics(), /"id": "sbo-rt-content"/);
  });

  await check('diagnostics on a non-book page omit the path', async () => {
    await page.goto(ORIGIN + '/u/acct-0000-invented/');
    await settle(page);
    const text = await diagnostics();
    assert.ok(!text.includes('acct-0000'), text.slice(0, 200));
    assert.equal(JSON.parse(text).readerPath, false);
  });

  // The page-turn animation now running, if any.
  const turning = () => page.evaluate(() => document.getAnimations()
    // Finished ones count too: one left holding its last frame would distort the next turn.
    .filter((a) => a.effect.pseudoElement?.startsWith('::view-transition'))
    .map((a) => a.effect.pseudoElement));
  const turnDone = () => page.locator('html[data-orx-turn]').count().then((n) => n === 0);

  await check('3D page turn: old sheet lifts forward, previous sheet swings back, then cleans up', async () => {
    await set({ spread: true, black: false, flip: true });
    await fresh();
    for (const [key, side, now] of [['ArrowRight', 'old', 2], ['ArrowLeft', 'new', 1]]) {
      await press(page, key, 200);
      assert.deepEqual(await turning(), ['::view-transition-' + side + '(root)']);
      await page.screenshot({ path: SHOTS + '/flip-' + side + '.png' });
      await settle(page, 700);
      assert.deepEqual([await turning(), await turnDone(), (await counter(page)).now], [[], true, now]);
    }
  });

  await check('3D page turn: later turns move only the sheet', async () => {
    await fresh();
    for (const [key, still] of [['ArrowRight', 'new'], ['ArrowRight', 'new'], ['ArrowLeft', 'old'], ['ArrowRight', 'new']]) {
      await press(page, key, 250);
      assert.equal(await page.evaluate((side) => getComputedStyle(document.documentElement, '::view-transition-' + side + '(root)').transform, still), 'none');
      await settle(page, 600);
      assert.deepEqual(await turning(), []);
    }
  });

  await check('3D page turn: arrow button clicks during a turn are not lost', async () => {
    for (const gap of [30, 150, 400]) {
      await fresh();
      const box = await page.locator('#orx-ui .next').boundingBox();
      for (let i = 0; i < 4; i++) {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await settle(page, gap);
      }
      await settle(page, 900);
      assert.equal((await counter(page)).now, 5, 'gap ' + gap);
    }
  });

  await check('3D page turn: a re-layout mid-turn keeps a bar found only by position', async () => {
    await fresh();
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;top:0;left:0;right:0;height:100px;background:#fafafa"></div>'));
    await settle(page);
    const before = [(await state(page)).h, (await counter(page)).total];
    await press(page, 'ArrowRight', 150);
    await page.evaluate(() => document.querySelector('footer.legal').append('.'));
    await settle(page, 150);
    assert.deepEqual([(await state(page)).h, (await counter(page)).total], before);
    await settle(page, 900);
    assert.deepEqual([(await state(page)).h, (await counter(page)).total, (await counter(page)).now], [...before, 2]);
  });

  await check('3D page turn: quick presses lose no pages', async () => {
    await fresh();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await settle(page, 900);
    assert.deepEqual([(await counter(page)).now, await turnDone()], [5, true]);
  });

  await check('3D page turn: interrupting a running turn or resizing does not crash the tab', async () => {
    await fresh();
    for (let i = 0; i < 6; i++) await press(page, i % 3 === 2 ? 'ArrowLeft' : 'ArrowRight', 150);
    assert.equal((await counter(page)).now, 3);
    await press(page, 'ArrowRight', 150);
    await page.setViewportSize({ width: 1300, height: 850 });
    await settle(page, 700);
    assert.deepEqual([await turnDone(), await page.locator('#orx-turn').count()], [true, 0]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
  });

  await check('3D page turn: turning the spread off mid-turn cleans up', async () => {
    await fresh();
    await press(page, 'ArrowRight', 150);
    await set({ spread: false });
    assert.deepEqual([await turning(), await turnDone(), (await state(page)).spread], [[], true, false]);
    await set({ spread: true });
  });

  await check('3D page turn: none when switched off or with reduced motion', async () => {
    for (const [values, motion] of [[{ flip: false }, 'no-preference'], [{ flip: true }, 'reduce']]) {
      await set(values);
      await page.emulateMedia({ reducedMotion: motion });
      await fresh();
      await press(page, 'ArrowRight', 150);
      assert.deepEqual([await turning(), (await counter(page)).now], [[], 2]);
    }
    await page.emulateMedia({ reducedMotion: null });
  });

  await check('3D page turn works on true black', async () => {
    await set({ black: true });
    await fresh();
    await press(page, 'ArrowRight', 250);
    assert.equal((await turning()).length, 1);
    await page.screenshot({ path: SHOTS + '/flip-black.png' });
  });

  await check('no page errors and no unexpected requests', async () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(blocked.filter((u) => !u.endsWith('favicon.ico')), []);
  });

  await context.close();
  fs.rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + '/' + results.length + ' passed. Screenshots: ' + SHOTS);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
