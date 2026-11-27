// Every site-specific selector lives here. None of them has been verified against
// the live reader; use "Copy page diagnostics" in the popup to check and adjust.
globalThis.ORX_CONFIG = {
  // Only chapter pages: /library/view/{slug}/{id}/{file}
  readerPath: /^\/library\/view\/[^/]+\/[^/]+\/.+/,
  bookPrefix: /^\/library\/view\/[^/]+\/[^/]+\//,
  // Tried in order; the first match with enough text wins. Then a content heuristic.
  content: [
    '#sbo-rt-content',
    '#book-content',
  ],
  // Weaker guesses that may wrap more than the chapter; used only if they hold real text.
  contentFallback: [
    '[data-testid="contentViewer"]',
    '[data-testid="enhancedAnnotatable"]',
    '.orm-ChapterReader-readerContainer',
  ],
  // Only links to another file of the same book are ever clicked.
  next: [
    'nav#content-navigation div[class*="nextContainer"] a',
    'a[rel="next"]',
    'a[aria-label^="Next"]',
  ],
  prev: [
    'nav#content-navigation div[class*="prev"] a',
    'a[rel="prev"]',
    'a[aria-label^="Prev"]',
  ],
  // Possible fixed or sticky bars. They are measured and avoided, never hidden.
  bars: ['#orm-global-site-header', 'header', 'footer', '[class*="BottomBar"]', '[class*="bottomBar"]'],

  twoPageMinWidth: 900, // below this the spread falls back to one page
  maxSpreadWidth: 1440,
  maxSinglePageWidth: 760,
  columnGap: 64,
  sidePadding: 40,
  verticalPadding: 36,
};
