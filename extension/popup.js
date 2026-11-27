const boxes = ['black', 'spread', 'flip'].map((id) => document.getElementById(id));
const status = document.getElementById('status');
const out = document.getElementById('out');

const show = (values) => boxes.forEach((b) => { if (b.id in values) b.checked = !!values[b.id]; });
chrome.storage.local.get({ black: false, spread: false, flip: true }).then(show);
chrome.storage.onChanged.addListener((changes) => {
  show(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.newValue])));
});
boxes.forEach((b) => b.addEventListener('change', () => chrome.storage.local.set({ [b.id]: b.checked })));

document.getElementById('diag').addEventListener('click', async () => {
  let text;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    text = await chrome.tabs.sendMessage(tab.id, { type: 'orx-diagnostics' });
  } catch {
    status.textContent = 'Open a book chapter on learning.oreilly.com, reload it, and try again.';
    return;
  }
  out.value = text;
  out.hidden = false;
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Copied. Structure only; check it before sharing.';
  } catch {
    out.select();
    status.textContent = 'Could not copy automatically. Press Cmd+C.';
  }
});
