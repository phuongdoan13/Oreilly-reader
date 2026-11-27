// Restyles the chapter the site has already loaded. It makes no network requests and
// never stores or copies book text. Chapters change only on a key press or click.
(() => {
  'use strict';
  const cfg = globalThis.ORX_CONFIG;
  const root = document.documentElement;
  const settings = { black: false, spread: false, flip: true };

  let target = null;      // element holding the chapter
  let matchedBy = null;
  let layout = null;      // geometry while the spread is active
  let anchor = null;      // reading position: { node, offset }
  let intent = null;      // pending jump: { type: 'start' | 'end' | 'hash', until }
  let lastPath = null;
  let lostAt = 0;
  let dirty = true;
  let timer = 0;
  let styleEl = null;
  let ui = null;
  let lastScrollY = 0;
  let wheelAt = 0;
  let mouseDown = false;
  let leavingAt = 0;      // a chapter link was just clicked
  let departed = null;    // what the chapter looked like when a link away from it was clicked
  let fullLength = 0;     // text length of the chapter at the last good sync (a number only)
  let held = null;        // spread to return to while a re-render has emptied the chapter
  let flip = null;        // page turn being animated: { apply, transition, started, animation }
  let measured = null;    // the bars as last measured

  // ---------- finding the chapter ----------

  const OUTSIDE = 'nav, header, footer, aside, [role="dialog"]';

  function heuristic() {
    const blocks = [...document.querySelectorAll('p, li, pre')].filter((e) => !e.closest(OUTSIDE));
    const sizes = blocks.map((e) => e.textContent.length);
    const total = sizes.reduce((a, b) => a + b, 0);
    if (blocks.length < 4 || total < 600) return null;
    const share = (el) => blocks.reduce((sum, b, i) => sum + (el.contains(b) ? sizes[i] : 0), 0);
    let el = document.body;
    for (;;) {
      const child = [...el.children].find((c) => share(c) >= total * 0.8);
      if (!child || child.matches('p, li, pre, ul, ol')) break;
      // Do not step past the chapter's own title or intro to one big section.
      const own = el === document.body ? [] : [...el.querySelectorAll(':scope > :is(h1, h2, p), :scope > header h1')];
      if (own.some((e) => !child.contains(e) && (e.tagName !== 'P' || share(e) > 0))) break;
      el = child;
    }
    return el === document.body ? null : el;
  }

  function findTarget() {
    for (const selector of [...cfg.content, ...cfg.contentFallback]) {
      const el = document.querySelector(selector);
      const minimum = cfg.content.includes(selector) ? 1 : 600;
      if (el && el.textContent.trim().length >= minimum) {
        matchedBy = selector;
        return el;
      }
    }
    if (target && target.isConnected && matchedBy === 'heuristic') return target;
    const found = heuristic();
    matchedBy = found ? 'heuristic' : null;
    return found;
  }

  // ---------- marking (all reversible) ----------

  const MARKS = ['data-orx-target', 'data-orx-anc', 'data-orx-unfix', 'data-orx-unclip', 'data-orx-unblock', 'data-orx-wide', 'data-orx-bar',
    'data-orx-dark', 'data-orx-light', 'data-orx-diagram'];
  const BLACK_MARKS = ['data-orx-bar', 'data-orx-dark', 'data-orx-light', 'data-orx-diagram'];
  const MATH = 'math, mjx-container, .MathJax, .katex';
  const REPLACED = 'img, video, iframe, input, textarea, select, button, canvas, object, embed';

  function clearMarks(names = MARKS) {
    for (const name of names) document.querySelectorAll('[' + name + ']').forEach((e) => e.removeAttribute(name));
  }

  const mark = (el, name) => { if (!el.hasAttribute(name)) el.setAttribute(name, ''); };

  function markChain() {
    mark(target, 'data-orx-target');
    for (let e = target.parentElement; e && e !== root; e = e.parentElement) {
      mark(e, 'data-orx-anc');
      if (settings.spread && e !== document.body && /fixed|absolute/.test(getComputedStyle(e).position)) mark(e, 'data-orx-unfix');
    }
  }

  // Find content that would not split across pages or would be clipped.
  function openUpContent() {
    clearMarks(['data-orx-unclip', 'data-orx-unblock', 'data-orx-wide']);
    for (const el of target.querySelectorAll('*')) {
      if (el.closest('svg, ' + MATH) || el.matches(REPLACED)) continue;
      const s = getComputedStyle(el);
      // Tiny boxes are usually screen-reader-only text; leave those alone.
      if (el.offsetWidth > 4 && el.offsetHeight > 4) {
        const clips = /auto|scroll|hidden/.test(s.overflowX + s.overflowY);
        // A fixed height whose content runs out of it, over whatever follows.
        const spills = el.matches('div, section, article, aside, blockquote, figure, main, li, p') &&
          /^(block|flow-root|list-item)$/.test(s.display) && el.scrollHeight > el.clientHeight + 4;
        if (clips || spills || (s.contain && s.contain !== 'none')) mark(el, 'data-orx-unclip');
      }
      // An inline-block never splits, so open any that holds blocks or is more than a few lines tall.
      if (s.display === 'inline-block' && (el.offsetHeight > Math.min(200, layout.height) ||
          el.querySelector(':scope > :is(p, div, pre, table, ul, ol, section, figure)'))) {
        mark(el, 'data-orx-unblock');
      }
    }
    const columnWidth = layout.cols === 2 ? (layout.width - cfg.columnGap) / 2 : layout.width;
    for (const table of target.querySelectorAll('table')) {
      if (table.offsetWidth > columnWidth + 1) mark(table, 'data-orx-wide');
    }
  }

  // ---------- black theme: what CSS alone cannot decide ----------

  const colour = (value) => {
    const parts = value.match(/^rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return parts && { rgb: parts.slice(0, 3), alpha: parts[3] ?? 1 };
  };
  const luminance = (rgb) => rgb.map((c) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

  // Outside the chapter (notices, drawers, menus, popups): darken light surfaces and
  // lighten dark text, judged by the colours each element actually ends up with.
  function darkenOutside(el = document.body) {
    if (el === target || el === ui?.host || el.matches('script, style, link, template, noscript, img, video, canvas, iframe, object, embed')) return;
    if (el !== document.body && !el.hasAttribute('data-orx-anc')) {
      const s = getComputedStyle(el);
      const background = colour(s.backgroundColor);
      // A strongly coloured empty box carries meaning in its colour (swatch, progress fill).
      const swatch = background && !el.textContent.trim() &&
        Math.max(...background.rgb) - Math.min(...background.rgb) > 60;
      if (!swatch && ((background && background.alpha > 0.5 && luminance(background.rgb) > 0.18) || s.backgroundImage.includes('gradient('))) {
        mark(el, 'data-orx-dark');
      }
      const text = colour(s.color);
      if (text && luminance(text.rgb) < 0.25) mark(el, 'data-orx-light');
    }
    if (el.matches('svg')) return;
    for (const child of el.children) darkenOutside(child);
  }

  // Diagrams that need a light backing: sizeable SVGs (not icons or math) and empty
  // boxes drawn with a background image.
  function markDiagrams() {
    for (const el of target.querySelectorAll('svg, :empty')) {
      if (el.parentElement.closest('svg, ' + MATH)) continue;
      const isSvg = el.matches('svg');
      if (!isSvg && (el.matches(REPLACED) || !getComputedStyle(el).backgroundImage.includes('url('))) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 48 && r.height >= 48) mark(el, 'data-orx-diagram');
    }
  }

  // ---------- geometry ----------

  // Height taken by fixed or sticky bars at the top and bottom of the window.
  function insets() {
    const found = new Set();
    for (const selector of cfg.bars) document.querySelectorAll(selector).forEach((e) => found.add(e));
    for (const y of [2, innerHeight - 3]) {
      for (let e of document.elementsFromPoint(innerWidth / 2, y)) {
        for (; e && e !== document.body && e !== root; e = e.parentElement) found.add(e);
      }
    }
    let top = 0;
    let bottom = 0;
    const bars = [];
    for (const el of found) {
      if (el === ui?.host || el.contains(target) || target.contains(el)) continue;
      const s = getComputedStyle(el);
      if (!/fixed|sticky/.test(s.position) || s.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.height < 1 || r.height > innerHeight * 0.3 || r.width < innerWidth * 0.5) continue;
      bars.push(el);
      const atTop = s.position === 'sticky' ? s.top !== 'auto' : r.top < innerHeight / 2;
      if (atTop) top = Math.max(top, Math.ceil(r.height + (s.position === 'sticky' ? parseFloat(s.top) || 0 : Math.max(0, r.top))));
      else bottom = Math.max(bottom, Math.ceil(s.position === 'sticky' ? r.height + (parseFloat(s.bottom) || 0) : innerHeight - r.top));
    }
    return { top, bottom, bars };
  }

  const docTop = () => target.getBoundingClientRect().top + scrollY;
  const spreadY = (n) => docTop() - layout.top + n * layout.stride;
  const position = () => (scrollY - spreadY(0)) / layout.stride; // 0 = first spread
  const clamp = (n) => Math.max(0, Math.min(layout.count - 1, n));
  const rowAt = (clientTop) => clamp(Math.floor((clientTop + scrollY - docTop() + 2) / layout.stride));

  function rowOfAnchor() {
    if (!anchor || !anchor.node.isConnected || !target.contains(anchor.node)) return null;
    const range = document.createRange();
    const length = anchor.node.nodeValue.length;
    range.setStart(anchor.node, Math.min(anchor.offset, Math.max(0, length - 1)));
    range.setEnd(anchor.node, Math.min(anchor.offset + 1, length));
    const rect = range.getClientRects()[0];
    return rect ? rowAt(rect.top) : null;
  }

  function rowOfHash() {
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* keep raw */ }
    const el = id && document.getElementById(id);
    if (!el || !target.contains(el)) return null;
    const rect = el.getClientRects()[0];
    return rect ? rowAt(rect.top) : null;
  }

  // Remember which character is at the top of what is on screen (a node reference only).
  function captureAnchor() {
    if (!target) return null;
    const box = target.getBoundingClientRect();
    const from = Math.max(box.top, layout ? layout.top : insets().top) + 4;
    const lefts = [box.left + 6];
    if (layout?.cols === 2) lefts.push(box.left + (box.width + cfg.columnGap) / 2 + 6);
    for (const x of lefts) {
      for (let y = from; y < Math.min(innerHeight, box.bottom); y += 12) {
        const caret = document.caretPositionFromPoint(x, y);
        const node = caret?.offsetNode;
        if (node?.nodeType === Node.TEXT_NODE && target.contains(node) && node.nodeValue.trim()) {
          return { node, offset: caret.offset };
        }
      }
    }
    return null;
  }

  // ---------- spread ----------

  function applySpread() {
    const viewHeight = innerHeight;
    // While a turn runs, hit testing sees only the page root, so bars would be missed.
    const bars = (flip && measured) || (measured = insets());
    const top = bars.top + cfg.verticalPadding;
    const height = viewHeight - top - bars.bottom - cfg.verticalPadding;
    if (height < 160) return leaveSpread();

    mark(root, 'data-orx-spread'); // first, so the site's width limits are lifted before measuring
    const parent = target.parentElement;
    const ps = getComputedStyle(parent);
    const parentWidth = parent.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight);
    const available = Math.floor(Math.min(parentWidth, root.clientWidth)) - 2 * cfg.sidePadding;
    const cols = available >= cfg.twoPageMinWidth ? 2 : 1;
    let width = Math.max(200, Math.min(available, cols === 2 ? cfg.maxSpreadWidth : cfg.maxSinglePageWidth));
    if (cols === 2 && (width - cfg.columnGap) % 2) width -= 1;

    if (!styleEl?.isConnected) {
      styleEl = document.createElement('style');
      styleEl.id = 'orx-vars';
      root.append(styleEl);
    }
    const previousMargin = layout?.marginTop || 0;
    const css = (marginTop) => 'html[data-orx-spread]{--orx-w:' + width + 'px;--orx-h:' + height + 'px;--orx-cols:' + cols +
      ';--orx-gap:' + cfg.columnGap + 'px;--orx-rowgap:' + (viewHeight - height) + 'px;--orx-mt:' + marginTop +
      'px;--orx-pb:' + (bars.bottom + cfg.verticalPadding) + 'px}';
    const resized = !layout || layout.width !== width || layout.height !== height || layout.cols !== cols;
    if (resized) styleEl.textContent = css(previousMargin);
    layout = { ...layout, top, height, width, cols, stride: viewHeight, bottom: bars.bottom, marginTop: previousMargin };

    // The first spread must be reachable even when the chapter starts at the very top.
    const marginTop = Math.max(0, Math.ceil(top - (docTop() - previousMargin)));
    layout.marginTop = marginTop;
    const text = css(marginTop);
    if (styleEl.textContent !== text) styleEl.textContent = text;

    if (resized || dirty) {
      // Re-marking closes the boxes for a moment; the shorter page would clamp the scroll position.
      const y = scrollY;
      openUpContent();
      if (scrollY !== y) scrollTo({ top: y, behavior: 'instant' });
    }
    dirty = false;

    const rowGap = viewHeight - height;
    layout.count = Math.max(1, Math.round((target.getBoundingClientRect().height + rowGap) / viewHeight));
    const signature = [Math.round(docTop()), layout.count, viewHeight, width, cols, top].join();
    const changed = signature !== layout.signature;
    layout.signature = signature;

    if (intent && !intent.wait && Date.now() > intent.until) intent = null;
    if (intent && !intent.wait) {
      const row = intent.type === 'end' ? layout.count - 1 : intent.type === 'hash' ? rowOfHash() ?? 0 : 0;
      goToSpread(row);
    } else if (changed && !intent) {
      const row = rowOfAnchor() ?? layout.current ?? 0;
      goToSpread(row, { keepAnchor: rowOfAnchor() !== null });
    } else if (anchor && !anchor.node.isConnected) {
      anchor = captureAnchor(); // re-rendered in place
    }
    updateUi();
  }

  function removeSpread() {
    endFlip();
    root.removeAttribute('data-orx-spread');
    clearMarks(['data-orx-unfix', 'data-orx-unclip', 'data-orx-unblock', 'data-orx-wide']);
    styleEl?.remove();
    styleEl = null;
    ui?.host.remove();
    ui = null;
    layout = null;
  }

  // The user turned the spread off: stay at the same text in the normal layout.
  function leaveSpread(after = removeSpread) {
    endFlip();
    const keep = layout?.current > 0 ? anchor?.node : null;
    after();
    if (keep?.isConnected) keep.parentElement.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  // Every move between spreads goes through here.
  function goToSpread(n, { keepAnchor = false } = {}) {
    layout.current = clamp(n);
    scrollTo({ top: spreadY(layout.current), behavior: 'instant' });
    lastScrollY = scrollY;
    if (!keepAnchor) anchor = captureAnchor();
    updateUi();
  }

  // ---------- 3D page turn ----------

  // The browser animates its own pictures of the screen before and after the move
  // (View Transitions), so no part of the chapter is copied.
  function flipTo(n, direction) {
    if (!settings.flip || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return goToSpread(n);
    }
    // Only the page area is cut out as the sheet. As it lifts toward the reader it grows,
    // passing in front of the site's bars.
    const box = target.getBoundingClientRect();
    const left = Math.max(0, box.left - 12);
    const clipPath = 'inset(' + (layout.top - cfg.verticalPadding) + 'px ' + Math.max(0, innerWidth - box.right - 12) + 'px ' +
      layout.bottom + 'px ' + left + 'px)';
    // Darkening shows the sheet on a light page; on true black it has to be lifted instead.
    const shade = settings.black ? 'contrast(0.78)' : 'brightness(0.7)';
    const sheet = (angle, filter) => ({ transform: 'perspective(3600px) rotateY(' + angle + 'deg)', transformOrigin: left + 'px 50%', filter });
    const flat = sheet(0, settings.black ? 'contrast(1)' : 'brightness(1)');
    const lifted = sheet(-90, shade);

    let applied = false;
    const apply = () => {
      if (applied || !layout) return;
      applied = true;
      goToSpread(n);
    };
    const moving = '::view-transition-' + (direction > 0 ? 'old' : 'new') + '(root)';
    // The clip must be a plain style rule. Inside the animation, Chrome 159 crashed the
    // tab when a running turn was skipped (a second key press).
    const clip = document.createElement('style');
    clip.id = 'orx-turn';
    clip.textContent = 'html[data-orx-turn]' + moving + '{clip-path:' + clipPath + '}';
    root.append(clip);
    root.setAttribute('data-orx-turn', direction > 0 ? 'next' : 'prev');
    const transition = document.startViewTransition(apply);
    const current = flip = { apply, transition, started: false };
    // A skipped turn rejects these; the move still happens.
    transition.updateCallbackDone.catch(() => {});
    transition.ready.then(() => {
      current.started = true;
      // Forward: the old sheet lifts away. Back: the previous sheet swings down again.
      current.animation = root.animate(direction > 0 ? [flat, lifted] : [lifted, flat], {
        duration: 550, easing: 'cubic-bezier(0.45, 0, 0.35, 1)', fill: 'both',
        pseudoElement: moving,
      });
    }, () => {});
    transition.finished.catch(() => {}).then(() => {
      // It holds its last frame, and would apply to the next turn too if not cancelled.
      current.animation?.cancel();
      if (flip !== current) return;
      flip = null;
      cleanFlip();
      schedule(); // measure again now that the page can be hit
    });
  }

  // Finish a turn at once, so that whatever comes next starts from the right place.
  function endFlip() {
    if (!flip) return;
    const { apply, transition, animation } = flip;
    flip = null;
    apply();
    animation?.cancel();
    transition.skipTransition();
    cleanFlip();
  }

  function cleanFlip() {
    root.removeAttribute('data-orx-turn');
    document.getElementById('orx-turn')?.remove();
  }

  // ---------- chapters ----------

  function chapterLink(direction) {
    const book = location.pathname.match(cfg.bookPrefix)?.[0];
    if (!book) return null;
    const usable = (a) => {
      if (!(a instanceof HTMLAnchorElement) || !a.getAttribute('href') || target.contains(a)) return false;
      const url = new URL(a.href, location.href);
      return url.origin === location.origin && url.pathname.startsWith(book) && url.pathname !== location.pathname;
    };
    for (const selector of cfg[direction]) {
      const hit = [...document.querySelectorAll(selector)].find(usable);
      if (hit) return hit;
    }
    const word = direction === 'next' ? 'next' : 'prev(ious)?';
    const label = new RegExp('^' + word + '(\\s+(chapter|section|page)\\b|\\s*[:›»→‹«←]|$)', 'i');
    return [...document.querySelectorAll('a[href]')].find((a) =>
      usable(a) && !a.closest('aside') && label.test((a.getAttribute('aria-label') || a.textContent).trim())) || null;
  }

  function changeChapter(direction) {
    if (Date.now() - leavingAt < 1500) return;
    const link = chapterLink(direction);
    if (!link) return toast(direction === 'next' ? 'No next chapter link found' : 'No previous chapter link found');
    leavingAt = Date.now();
    departed = snapshot();
    try {
      sessionStorage.setItem('orx-turn', JSON.stringify({ direction, from: location.pathname, at: Date.now() }));
    } catch { /* storage blocked: the chapter opens at its start */ }
    link.click();
  }

  // A single-page app may change the URL well before it swaps the text. Remember the
  // first and last text nodes (references and a numeric hash, never the text itself).
  const hash = (text) => { let h = 0; for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0; return h; };

  function snapshot() {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, (n) => n.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP);
    let first = null;
    let last = null;
    for (let node; (node = walker.nextNode());) { first ||= node; last = node; }
    return { from: location.pathname, at: Date.now(), marks: [first, last].filter(Boolean).map((node) => ({ node, sum: hash(node.data) })) };
  }

  const replaced = (old) => !!target.textContent.trim() &&
    old.marks.some(({ node, sum }) => !target.contains(node) || hash(node.data) !== sum);

  // Once the new text is there (or we give up waiting), the pending jump may start.
  function settleIntent() {
    const wait = intent?.wait;
    if (!wait || (!replaced(wait) && Date.now() < wait.deadline)) return;
    intent.wait = null;
    intent.until = Date.now() + 10000;
    anchor = null;
    if (layout) { layout.signature = ''; layout.current = 0; }
  }

  // direction: +1 or -1. Only called from a key press or click.
  function turn(direction, repeated = false) {
    if (!layout || intent?.wait) return; // the next chapter is still loading
    intent = null;
    // A turn the browser has not started yet is left to run: skipping it that early raises
    // an error. Any other turn is finished at once.
    const starting = !!flip && !flip.started;
    if (starting) flip.apply();
    else endFlip();
    const p = position();
    // A held key flicks through without animating.
    const move = (n) => (repeated || starting ? goToSpread(n) : flipTo(n, direction));
    if (direction > 0) {
      if (p < layout.count - 1 - 0.01) move(Math.floor(p + 0.01) + 1);
      else if (!repeated) changeChapter('next'); // a held key stops at the chapter end
    } else if (p > 0.01) {
      move(Math.ceil(p - 0.01) - 1);
    } else if (!repeated) {
      changeChapter('prev');
    }
  }

  function pathChanged() {
    endFlip();
    const previous = lastPath;
    const first = previous === null;
    lastPath = location.pathname;
    leavingAt = 0;
    anchor = null;
    held = null;
    fullLength = 0;
    dirty = true;
    const old = departed && departed.from === previous && Date.now() - departed.at < 20000 ? departed : null;
    departed = null;
    const wait = old && !replaced(old) ? { ...old, deadline: Date.now() + 10000 } : null;
    if (layout && !wait) { layout.signature = ''; layout.current = 0; }
    if (wait) setTimeout(schedule, 10050);
    let pending = null;
    try {
      pending = JSON.parse(sessionStorage.getItem('orx-turn'));
      sessionStorage.removeItem('orx-turn');
    } catch { /* ignore */ }
    const turned = pending && pending.from !== lastPath && Date.now() - pending.at < 20000;
    let type = null;
    if (turned) type = pending.direction === 'prev' ? 'end' : 'start';
    else if (location.hash) type = 'hash';
    else if (!first) type = 'start';
    intent = type && { type, until: Date.now() + 10000, wait };
  }

  // ---------- keep the page in the wanted state ----------

  function teardown() {
    resizeObserver.disconnect();
    // Nothing applied: do not touch the page.
    if (!target && !layout) return;
    const reset = () => {
      removeSpread();
      root.removeAttribute('data-orx-black');
      clearMarks();
    };
    // Only restore the place when the user turned the modes off on a chapter page.
    if (cfg.readerPath.test(location.pathname)) leaveSpread(reset);
    else reset();
    target = null;
    anchor = null;
    held = null;
    fullLength = 0;
    dirty = true;
  }

  // A re-render can empty the chapter for a moment. Leave the layout alone until it is back.
  function holding() {
    if (!layout || !target || location.pathname !== lastPath || !fullLength) return false;
    const length = target.isConnected ? target.textContent.trim().length : findTarget()?.textContent.trim().length || 0;
    if (length >= fullLength * 0.2 || (length && anchor?.node.isConnected)) return false;
    held ||= { current: layout.current, count: layout.count, until: Date.now() + 4000 };
    return Date.now() < held.until;
  }

  function sync() {
    clearTimeout(timer);
    timer = 0;
    const wanted = (settings.black || settings.spread) && cfg.readerPath.test(location.pathname);
    if (!wanted) {
      root.removeAttribute('data-orx-early');
      lastPath = null;
      return teardown();
    }
    if (holding()) return schedule(200);
    const found = findTarget();
    if (!found) {
      // During a chapter swap, stay black for a moment instead of flashing white.
      if (target) {
        lostAt ||= Date.now();
        if (Date.now() - lostAt < 4000) return schedule(500);
      }
      return teardown();
    }
    lostAt = 0;
    root.removeAttribute('data-orx-early'); // before any colour is measured
    const newPath = location.pathname !== lastPath;
    if (newPath) pathChanged();
    if (found !== target) {
      clearMarks();
      resizeObserver.disconnect();
      target = found;
      // Ancestors too: the target's width is pinned, so only they show that room has changed.
      for (let e = target; e; e = e.parentElement) resizeObserver.observe(e);
      if (layout) layout.signature = '';
      dirty = true;
    }
    settleIntent();
    const restore = held;
    held = null;
    if (restore) {
      anchor = null;
      dirty = true;
      if (layout) {
        layout.signature = '';
        layout.current = restore.current;
      }
    }
    // Turning the spread on mid-chapter keeps the reading position.
    if (settings.spread && !layout && (!intent || intent.type === 'hash') && target.getBoundingClientRect().top < 0) {
      anchor = captureAnchor();
      if (anchor) intent = null;    }
    markChain();
    root.toggleAttribute('data-orx-black', settings.black);
    if (settings.black) {
      insets().bars.forEach((bar) => mark(bar, 'data-orx-bar'));
      darkenOutside();
      markDiagrams();
    } else clearMarks(BLACK_MARKS);
    if (settings.spread) {
      applySpread();
      // A different number of spreads after a re-render: keep the same share of the way through.
      if (restore && layout && restore.count !== layout.count && restore.count > 1) {
        goToSpread(Math.round(restore.current / (restore.count - 1) * (layout.count - 1)));
      }
    } else if (layout) leaveSpread();
    fullLength = target.textContent.trim().length;
  }

  function schedule(delay = 60) {
    if (!timer) timer = setTimeout(sync, delay);
  }

  const resizeObserver = new ResizeObserver(() => schedule());
  const ours = (node) => node === styleEl || node === ui?.host || ['orx-vars', 'orx-ui', 'orx-turn'].includes(node.id);

  new MutationObserver((records) => {
    let relevant = false;
    let delay = 200; // attribute changes alone (menus, drawers) can wait a little
    for (const r of records) {
      if (ours(r.target) || (r.target.parentNode && ours(r.target.parentNode))) continue;
      const nodes = [...r.addedNodes, ...r.removedNodes];
      if (nodes.length && nodes.every(ours)) continue;
      relevant = true;
      if (r.type === 'attributes') continue;
      delay = 60;
      if (target?.contains(r.target)) dirty = true;
    }
    if (relevant) schedule(delay);
  }).observe(root, {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-hidden', 'aria-expanded'],
  });

  // ---------- on-screen controls ----------

  function updateUi() {
    if (!layout) return;
    if (!ui?.host.isConnected) {
      const host = document.createElement('div');
      host.id = 'orx-ui';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<style>' +
        '*{box-sizing:border-box;font:12px/1.4 -apple-system,system-ui,sans-serif}' +
        'button{position:fixed;z-index:2147483647;width:30px;height:72px;border:0;border-radius:6px;background:transparent;color:#888;font-size:24px;cursor:pointer;padding:0}' +
        'button:hover{background:rgba(128,128,128,.25)}' +
        '.counter,.toast{position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);color:#888;white-space:nowrap;pointer-events:none}' +
        '.toast{background:#222;color:#eee;padding:6px 12px;border-radius:6px}.toast:empty{display:none}' +
        '</style><button class="prev" aria-label="Previous page">‹</button><button class="next" aria-label="Next page">›</button>' +
        '<div class="counter" role="status"></div><div class="toast" role="alert"></div>';
      for (const [name, direction] of [['prev', -1], ['next', 1]]) {
        const button = shadow.querySelector('.' + name);
        button.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus on the page
        button.addEventListener('click', (e) => { if (e.isTrusted) turn(direction); });
      }
      root.append(host);
      ui = { host, shadow };
    }
    const q = (s) => ui.shadow.querySelector(s);
    const box = target.getBoundingClientRect();
    q('.prev').style.cssText = 'top:calc(50% - 36px);left:' + Math.max(0, box.left - 34) + 'px';
    q('.next').style.cssText = 'top:calc(50% - 36px);left:' + Math.min(root.clientWidth - 30, box.right + 4) + 'px';
    q('.counter').style.bottom = layout.bottom + 8 + 'px';
    q('.toast').style.bottom = layout.bottom + 40 + 'px';
    const now = clamp(Math.round(position())) + 1;
    const text = (layout.cols === 2 ? 'Spread ' : 'Page ') + now + ' of ' + layout.count;
    if (q('.counter').textContent !== text) q('.counter').textContent = text;
  }

  function toast(message) {
    const el = ui?.shadow.querySelector('.toast');
    if (!el) return;
    el.textContent = message;
    setTimeout(() => { el.textContent = ''; }, 2500);
  }

  // ---------- input ----------

  const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], [role="listbox"], [role="menu"], [role="dialog"], audio, video';
  const PRESSABLE = 'button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"]';

  // Widgets with their own use for the paging keys.
  const WIDGET = 'dialog, [role="alertdialog"], [role="tablist"], [role="tab"], [role="radiogroup"], [role="radio"], [role="tree"], [role="grid"], [role="menubar"], [role="menuitem"]';
  const MODAL = 'dialog:modal, [aria-modal="true"], [role="alertdialog"]';

  const modalOpen = () => [...document.querySelectorAll(MODAL)].some((el) => {
    const r = el.getBoundingClientRect();
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  });

  // Focus is in a sidebar, menu or scrolling panel beside the chapter.
  function elsewhere(el) {
    if (!(el instanceof Element) || target.contains(el)) return false;
    if (el.closest('aside')) return true;
    const nav = el.closest('nav');
    // The bar holding the chapter links keeps paging: it has focus after a click on "Next".
    if (nav && !['next', 'prev'].some((d) => { const link = chapterLink(d); return link && nav.contains(link); })) return true;
    for (let e = el; e && e !== document.body && e !== root; e = e.parentElement) {
      if (!e.contains(target) && e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return true;
    }
    return false;
  }

  addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing) return;
    const el = e.composedPath()[0];
    const inside = (selector) => el instanceof Element && el.closest(selector);
    if (inside(TYPING) || el?.isContentEditable) return;

    // Option+Shift+K: black theme. Option+Shift+P: two pages.
    if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && (e.code === 'KeyK' || e.code === 'KeyP')) {
      if (!cfg.readerPath.test(location.pathname) || e.repeat) return;
      e.preventDefault();
      const key = e.code === 'KeyK' ? 'black' : 'spread';
      chrome.storage.local.set({ [key]: !settings[key] });
      return;
    }

    userActed();
    if (!layout || e.altKey || e.metaKey || e.ctrlKey) return;
    if (inside(WIDGET) || modalOpen() || elsewhere(el)) return;
    let direction = 0;
    if (e.code === 'Space') {
      if (inside(PRESSABLE)) return;
      direction = e.shiftKey ? -1 : 1;
    } else if (!e.shiftKey) { // Shift+arrows extends a selection
      if (e.key === 'ArrowRight' || e.key === 'PageDown') direction = 1;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') direction = -1;
    }
    if (!direction) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // the site's own arrow shortcuts must not also fire
    turn(direction, e.repeat);
  }, true);

  // Input ends a pending jump, but not one still waiting for the new chapter's text.
  function userActed() {
    if (!intent?.wait) intent = null;
  }

  addEventListener('wheel', () => { wheelAt = Date.now(); userActed(); }, { capture: true, passive: true });
  addEventListener('mousedown', () => { mouseDown = true; userActed(); }, true);
  // The site's own chapter links: note the old text, as changeChapter does.
  addEventListener('click', (e) => {
    const link = e.isTrusted && target && e.target instanceof Element && e.target.closest('a[href]');
    const book = location.pathname.match(cfg.bookPrefix)?.[0];
    if (!link || !book) return;
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && url.pathname.startsWith(book) && url.pathname !== location.pathname) departed = snapshot();
  }, true);
  addEventListener('mouseup', () => { mouseDown = false; }, true);

  // While a turn runs, every press lands on the page root. Pass presses on the arrow
  // buttons through; any other press just finishes the turn.
  addEventListener('mousedown', (e) => {
    if (!flip || !ui || !e.isTrusted || e.button !== 0 || e.target !== root) return;
    for (const [name, direction] of [['prev', -1], ['next', 1]]) {
      const r = ui.shadow.querySelector('.' + name).getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        e.preventDefault();
        return turn(direction);
      }
    }
    if (flip.started) endFlip();
  }, true);

  // After free scrolling (trackpad, find in page), settle on a whole spread.
  // Outside the chapter's range scrolling stays free, so footers stay readable.
  addEventListener('scrollend', () => {
    if (!layout || !target) return;
    // An emptied or re-rendered chapter clamps the scroll; that is not the reader moving.
    if (held || (anchor && !anchor.node.isConnected) || target.textContent.trim().length < fullLength * 0.2) return schedule();
    const direction = Math.sign(scrollY - lastScrollY);
    lastScrollY = scrollY;
    if (mouseDown || !getSelection().isCollapsed) return updateUi();
    const p = position();
    if (p < 0 || p > layout.count - 1) return updateUi();
    let n = Math.round(p);
    if (Date.now() - wheelAt < 1000 && direction) n = direction > 0 ? Math.ceil(p - 0.02) : Math.floor(p + 0.02);
    if (Math.abs(scrollY - spreadY(n)) > 1.5) return goToSpread(n);
    // Keep the exact reading position unless the reader actually moved to another spread.
    if (clamp(n) !== layout.current || !anchor) {
      layout.current = clamp(n);
      anchor = captureAnchor();
    }
    updateUi();
  });

  function jumpToHash() {
    setTimeout(() => {
      if (!layout || !target) return;
      const row = rowOfHash();
      if (row !== null) goToSpread(row);
    }, 30);
  }
  addEventListener('hashchange', jumpToHash);
  addEventListener('click', (e) => {
    const link = e.target instanceof Element && e.target.closest('a[href*="#"]');
    if (link && target?.contains(link)) jumpToHash();
  }, true);

  addEventListener('resize', () => schedule());
  addEventListener('popstate', () => schedule());
  addEventListener('load', () => { dirty = true; schedule(); }, true); // late images
  document.fonts.ready.then(() => schedule());
  document.fonts.addEventListener('loadingdone', () => { dirty = true; schedule(); });
  globalThis.navigation?.addEventListener('currententrychange', () => schedule());

  // ---------- settings and popup ----------

  chrome.storage.local.get(settings).then((stored) => {
    Object.assign(settings, stored);
    sync();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const key of ['black', 'spread', 'flip']) if (key in changes) settings[key] = !!changes[key].newValue;
    sync();
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'orx-diagnostics') return;
    if (!cfg.readerPath.test(location.pathname)) return reply(globalThis.ORX_DIAGNOSTICS(null, null, {}));
    const found = target || findTarget();
    reply(globalThis.ORX_DIAGNOSTICS(found, matchedBy, {
      settings: { ...settings },
      insets: found ? (({ top, bottom }) => ({ top, bottom }))(insets()) : null,
      layout: layout && { cols: layout.cols, width: layout.width, height: layout.height, count: layout.count },
      nextLinkFound: !!(target && chapterLink('next')),
      prevLinkFound: !!(target && chapterLink('prev')),
    }));
  });
})();
