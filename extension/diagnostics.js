// Structural facts only: tag names, ids, class names, data-testid, sizes, styles and the
// URL path of a chapter page. Never text content, link addresses, labels, other attribute
// values or query strings. Books often build ids from heading words, so only the ids named
// below or in config.js are shown; any other is reported as "(has id)".
globalThis.ORX_DIAGNOSTICS = (target, matchedBy, state) => {
  const cfg = globalThis.ORX_CONFIG;
  if (!cfg.readerPath.test(location.pathname)) {
    return JSON.stringify({ diagnostics: 1, readerPath: false, note: 'Open a book chapter and try again.' }, null, 1);
  }
  const selectors = [cfg.content, cfg.contentFallback, cfg.next, cfg.prev, cfg.bars].flat().join(' ');
  const knownIds = new Set(['content-panel', ...[...selectors.matchAll(/#([\w-]+)/g)].map((m) => m[1])]);
  const safeId = (e) => (!e.id ? undefined : knownIds.has(e.id) ? e.id : '(has id)');
  const safe = (v) => (v ? String(v).split(/\s+/).filter((t) => t && !t.includes('@')).join(' ').slice(0, 160) : undefined);
  const describe = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return {
      tag: e.tagName.toLowerCase(),
      id: safeId(e),
      class: safe(e.getAttribute('class')),
      testid: safe(e.getAttribute('data-testid')),
      size: Math.round(r.width) + 'x' + Math.round(r.height),
      style: [s.display, s.position, 'overflow:' + s.overflowY, 'maxw:' + s.maxWidth].join(' '),
    };
  };
  const outside = (e) => !target || !target.contains(e);
  const list = (selector, limit) => [...document.querySelectorAll(selector)].filter(outside).slice(0, limit);

  const chain = [];
  for (let e = target; e; e = e.parentElement) chain.push(describe(e));

  const tags = {};
  const blockers = new Map();
  if (target) {
    for (const e of target.querySelectorAll('*')) {
      const tag = e.tagName.toLowerCase();
      tags[tag] = (tags[tag] || 0) + 1;
      const s = getComputedStyle(e);
      const why = [
        /auto|scroll|hidden/.test(s.overflowX + s.overflowY) && 'overflow',
        s.display === 'inline-block' && 'inline-block',
        s.contain !== 'none' && 'contain',
      ].filter(Boolean).join(',');
      if (why && blockers.size < 30) blockers.set(tag + '|' + safe(e.getAttribute('class')) + '|' + why, true);
    }
  }

  return JSON.stringify({
    diagnostics: 1,
    path: location.pathname,
    readerPath: cfg.readerPath.test(location.pathname),
    viewport: innerWidth + 'x' + innerHeight + ' @' + devicePixelRatio,
    page: document.documentElement.scrollWidth + 'x' + document.documentElement.scrollHeight,
    matchedBy,
    selectorCounts: Object.fromEntries([...cfg.content, ...cfg.contentFallback, ...cfg.next, ...cfg.prev, ...cfg.bars]
      .map((s) => [s, document.querySelectorAll(s).length])),
    state,
    chain,
    bars: list('header, nav, aside, footer', 20).map((e) => describe(e)),
    controls: list('button[data-testid], nav a, a[rel], a[aria-label], button[aria-label]', 60).map((e) => {
      const label = e.getAttribute('aria-label') || '';
      return {
        ...describe(e),
        parentClass: safe(e.parentElement.getAttribute('class')),
        inside: e.closest('nav, header, aside, footer')?.tagName.toLowerCase(),
        labelStartsWith: label.match(/^(next|prev)/i)?.[1].toLowerCase(),
      };
    }),
    contentTags: tags,
    contentBlockers: [...blockers.keys()],
  }, null, 1);
};
