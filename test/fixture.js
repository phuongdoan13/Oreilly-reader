// A made-up stand-in for a book reader. All text is invented. It only imitates the
// structure that second-hand sources describe; it is not copied from any site.
'use strict';
const BOOK = '/library/view/invented-book/0000000000000/';
const WORDS = 'lantern harbor quiet meadow copper signal drifting orchard velvet compass morning ledger pebble thistle amber cloud'.split(' ');
const sentence = (seed) => Array.from({ length: 9 + (seed % 7) }, (_, i) => WORDS[(seed * 7 + i * 5 + i) % WORDS.length]).join(' ') + '. ';
const para = (c, i) => '<p data-p="' + i + '">Chapter ' + c + ', paragraph ' + i + '. ' +
  Array.from({ length: 2 + (i % 4) }, (_, k) => sentence(c * 100 + i * 3 + k)).join('') + '</p>';

const tall = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="2000"><rect width="600" height="2000" fill="none" stroke="black" stroke-width="12"/><path d="M0 0L600 2000M600 0L0 2000" stroke="black" stroke-width="8"/></svg>');

function chapterBody(c, count) {
  let html = '<h1 id="invented-heading-words">Invented chapter ' + c + '</h1>';
  for (let i = 1; i <= count; i++) {
    html += para(c, i);
    if (i % 12 === 0) html += '<h2 id="part-' + i + '">Part ' + i / 12 + '</h2>';
    if (i === 3) html += '<p><a href="#part-36" class="jump">Jump to a later part</a> and <mark>a highlighted phrase</mark>.</p>';
    if (i === 5) html += '<div class="orm-ChapterReader-codeSnippetContainer" style="overflow:auto;max-height:200px"><pre data-type="programlisting">' +
      Array.from({ length: 90 }, (_, n) => 'line_' + (n + 1) + ' = ' + (n % 9 === 0 ? '"' + 'x'.repeat(220) + '"' : n)).join('\n') + '</pre></div>';
    if (i === 9) html += '<div style="overflow:auto"><table><tr>' + Array.from({ length: 9 }, (_, n) => '<th>column_heading_number_' + n + '</th>').join('') + '</tr>' +
      Array.from({ length: 30 }, (_, r) => '<tr>' + Array.from({ length: 9 }, (_, n) => '<td style="white-space:nowrap">value ' + r + '.' + n + '</td>').join('') + '</tr>').join('') + '</table></div>';
    if (i === 14) html += '<figure><img alt="" src="' + tall + '" width="600" height="2000"><figcaption>A tall invented figure</figcaption></figure>';
    if (i === 18) html += '<div style="display:inline-block;width:100%">' + Array.from({ length: 14 }, (_, n) => para(c, 1000 + n)).join('') + '</div>';
    if (i === 24) html += '<div style="height:300px;overflow:hidden" class="boxed">' + Array.from({ length: 8 }, (_, n) => para(c, 2000 + n)).join('') + '</div>';
    if (i === 30) html += '<div data-type="note" style="background:#eef;color:#111"><p data-p="3000">An invented note.</p></div>';
  }
  return html + '<p data-p="9999">The last invented paragraph of chapter ' + c + '.</p>';
}

const lengths = { 1: 60, 2: 40, 3: 8 };
const navHtml = (c) => (c > 1 ? '<div class="x-previousContainer"><a href="' + BOOK + 'ch0' + (c - 1) + '.html">Previous chapter</a></div>' : '') +
  (c < 3 ? '<div class="x-nextContainer"><a href="' + BOOK + 'ch0' + (c + 1) + '.html">Next chapter</a></div>' : '');

// No known selectors; most of the text sits in one section after a title and a short intro.
const sections = () => '<h1>Invented title</h1><p>A short invented intro.</p><section class="big" id="surviving-the-invented-uprising">' +
  Array.from({ length: 30 }, (_, i) => para(1, i + 1)).join('') + '</section>';

// variant: 'reader' (known ids, SPA links) | 'plain' (no known selectors) | 'empty' | 'sections' |
// 'late' (the chapter mounts after a delay) | 'bare' (too little text to match, with ids inside)
function page(c, variant = 'reader') {
  const plain = ['plain', 'empty', 'sections', 'bare'].includes(variant);
  const content = variant === 'empty' ? '<p>Nothing to read here.</p>'
    : variant === 'bare' ? '<aside id="why-invented-zebras-matter"><header id="invented-secret-heading">x</header></aside>'
    : variant === 'sections' ? sections()
    : variant === 'late' ? '' : chapterBody(c, lengths[c]);
  return '<!doctype html><html lang="en" class="site"><head><meta charset="utf-8"><title>Invented fixture</title><style>' +
    'html,body{margin:0;height:100%;overflow:hidden;background:#fff;color:#222;font:17px/1.6 Georgia,serif}' +
    '#orm-global-site-header{position:fixed;top:0;left:0;right:0;height:56px;background:#fafafa;border-bottom:1px solid #ccc;z-index:5}' +
    '.bottomBar{position:fixed;bottom:0;left:0;right:0;height:40px;background:#fafafa;z-index:5}' +
    '.app{display:flex;height:100vh;padding-top:56px;box-sizing:border-box}' +
    '#content-panel{flex:1;overflow-y:auto;background:#fff;padding-bottom:60px}' +
    '.column,.orm-ChapterReader-readerContainer{max-width:700px;margin:0 auto;padding:20px;background:#fff}' +
    '#book-content #sbo-rt-content h1,#book-content #sbo-rt-content h2{color:#111;background:#fff}' +
    '#book-content #sbo-rt-content p{color:#333}' +
    'pre{background:#f4f4f4;overflow:auto;font-size:14px}td,th{border:1px solid #bbb;padding:4px}' +
    '</style></head><body>' +
    '<header id="orm-global-site-header"><input id="search" aria-label="Search"> <button type="button" data-testid="table-of-contents-button">Contents</button></header>' +
    '<div class="app"><main id="content-panel"><div class="' + (plain ? 'column' : 'orm-ChapterReader-readerContainer') + '">' +
    (plain ? '<div class="wrapper-a"><div class="wrapper-b">' : '<div id="book-content"><div id="sbo-rt-content">') + content + '</div></div>' +
    '<nav id="content-navigation">' + (variant === 'empty' ? '' : navHtml(c)) + '</nav>' +
    '<footer class="legal"><p>Copyright notice of the invented publisher.</p></footer>' +
    '</div></main></div><div class="bottomBar"></div>' +
    '<script>window.chapterClicks=0;window.siteArrowKeys=0;' +
    (variant === 'late' ? 'setTimeout(()=>{document.querySelector("#sbo-rt-content").innerHTML=' +
      JSON.stringify(chapterBody(c, lengths[c])).replace(/</g, '\\u003c') + '},1500);' : '') +
    'addEventListener("keydown",e=>{if(e.key.startsWith("Arrow"))window.siteArrowKeys++});' +
    'const chapters=' + JSON.stringify(variant === 'reader' ? Object.fromEntries([1, 2, 3].map((n) => [n, { body: chapterBody(n, lengths[n]), nav: navHtml(n) }])) : {}).replace(/</g, '\\u003c') + ';' +
    // imitate a single-page app: swap the chapter a moment after the URL changes
    'function show(){const n=+location.pathname.match(/ch0(\\d)/)[1];setTimeout(()=>{if(!chapters[n])return;' +
    'document.querySelector("#book-content").innerHTML="<div id=sbo-rt-content>"+chapters[n].body+"</div>";' +
    'document.querySelector("#content-navigation").innerHTML=chapters[n].nav},window.swapDelay||250)}' +
    'document.addEventListener("click",e=>{const a=e.target.closest("#content-navigation a");if(!a)return;window.chapterClicks++;' +
    'if(!chapters[1])return;e.preventDefault();history.pushState({},"",a.href);show()});addEventListener("popstate",show);' +
    '</script></body></html>';
}

module.exports = { BOOK, page };
