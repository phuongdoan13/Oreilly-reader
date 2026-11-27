# Reader Black & Spread

A personal Chrome extension for the O'Reilly book reader (learning.oreilly.com). It adds a true black theme and a two-page spread with a 3D page turn. Unofficial, not affiliated with O'Reilly. Needs Chrome 145 or newer.

**It has only been tested on a made-up mock page, never on the real site.**

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Open (or reload) a book chapter.

Both modes start off. Turn them on with a shortcut or the toolbar popup. The 3D page turn starts on and plays in the spread.

## Shortcuts (on a chapter page)

| Keys | Action |
|---|---|
| Option+Shift+K | True black theme on/off |
| Option+Shift+P | Two-page spread on/off |
| Right, Page Down, Space | Next spread, then next chapter (spread on only) |
| Left, Page Up, Shift+Space | Previous spread, then previous chapter, opening at its end (spread on only) |

The paging keys and the arrow buttons at the page edges work **only while the spread is on**. Keys are ignored while you type, while a modal dialog is open, and while focus is in a dialog, tab list, radio group, tree, grid, menu, sidebar or scrolling panel. Space is also left alone when a button or link has focus. Holding a key stops at the end of the chapter; press again to change chapter. While a new chapter is still loading, page turns are ignored (for at most 10 seconds). Narrow windows show one page.

## First run on the real site

Check that text appears in two columns, nothing is cut off, and turning past the last spread opens the next chapter. If something is wrong, open the popup on that chapter, click **Copy page diagnostics**, and paste the result wherever you are getting help. On a chapter page it lists tag names, class names, `data-testid`, styles, sizes and the URL path; elsewhere it lists nothing about the page. The path includes the book's name and number. Only ids named in the extension's settings are shown (others appear as `(has id)`, because books build ids from heading words). It leaves out page text and query strings. Class names and `data-testid` values are copied as they are, so read it first, and **do not paste anything containing words from a book into an AI tool** (see Terms of use).

Site selectors are all in `extension/config.js`. If none of them match, a text-based guess is used, which on some layouts may pick too large an area.

## Not verified against the real site

- Every selector: chapter container, next/previous links, header and bottom bars. They come from second-hand reports, plus a text-based guess as a last resort.
- Whether the shortcuts or arrow keys collide with the reader's own.
- A table-of-contents sidebar open next to the spread, the highlight/note popup, find in page, lazy-loaded images, and how fast chapters swap.
- The class names of the reader's highlights, notes and code colouring. Check that highlights, the highlight popup, menus and the copyright notice are readable in the black theme.

## Known limits

Spread:

- Very wide tables are squeezed to one column width, so words may break in the middle. Long addresses and commands wrap mid-word.
- Wide equations may run into the other page.
- Code lines are wrapped.
- A figure or table row taller than the page cannot be split cleanly.
- A chapter change the extension cannot see being started (browser back, or a site control that is not a link) assumes the new text is already there.

Black theme:

- A selected or active control may keep a stale colour until the theme is toggled.
- Strongly coloured boxes without text keep their colour.
- Code gets a small replacement palette for common highlighter class names (Pygments, Prism, highlight.js); other code colouring becomes plain light text.
- Images, large SVGs, embedded objects and empty background-image boxes get a light backing so dark line art stays visible. Small icons and math do not.
- Highlights other than `<mark>` and `annotator-hl*` classes lose their background. Zebra striping and other tinted backgrounds are removed; notes and warnings get a left border instead.
- Outside the chapter, light surfaces and dark text are recoloured from their computed colours. Not covered: pseudo-elements, shadow DOM, hover states, colours written in formats other than `rgb()`, and icons with a fixed dark fill.
- On a chapter page being loaded, everything is briefly painted black with light text (for up to 5 seconds if no chapter is found). Moving to a chapter from elsewhere without a full page load does not get this.

Page turn:

- The whole spread swings as one sheet hinged on its left edge, not a single leaf over the middle. A true leaf would need a copy of the chapter, which the extension does not make.
- It plays only between spreads of one chapter, not when changing chapter. Holding a key flicks through without it.
- The lifting sheet passes in front of the site's top and bottom bars.
- While it is moving (about half a second), a click on anything but the arrow buttons only finishes the turn.
- It is off when the system asks for reduced motion, and can be switched off in the popup.

No voice-over yet.

## Terms of use

The extension only restyles the chapter the site has already shown you. It makes no network requests, does not save or export book text, hides no notices, and changes chapter only when you press a key or click. It stores your three on/off settings, and, when you turn past a chapter's end, briefly notes in the tab's session storage the direction, the time and the previous page path (which names the book). The site's own scripts can read that note.

O'Reilly's [Membership Agreement](https://www.oreilly.com/membership-agreement) (last updated 2024-10-09) and [Terms of Service](https://www.oreilly.com/terms/) (2019-12-19) were read on 2026-11-26. Neither mentions browser extensions. Clauses that could apply, summarised:

- **No modifying content or making derivative works.** This is the one closest to a restyling extension. The wording does not say whether changing only how a page looks on your screen counts.
- A "Section" is what is shown at one time, and you click through to reach another.
- No automated retrieval of content.
- No extracting content to develop software, and no using it as input to AI. This matters for a later voice-over.
- No circumventing security measures, and no removing copyright notices.
- Access can be suspended for actual or alleged violations.

This is not legal advice. Whether a personal restyling extension is allowed is your call, or ask O'Reilly. Never paste book text, page source or screenshots of a book into an AI tool to get help with this extension.

## Test

```sh
cd test
npm install
npx playwright install chromium
npm test
```

The test serves the mock page under the real host name by intercepting requests; nothing goes to the network. Screenshots land in `test/shots/`.
