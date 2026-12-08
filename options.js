const tbody = document.getElementById('rules');
const template = document.getElementById('rule-row');
const status = document.getElementById('status');

function addRow(rule = { site: '', selector: '' }) {
  const row = template.content.firstElementChild.cloneNode(true);
  row.querySelector('input.site').value = rule.site || '';
  row.querySelector('input.selector').value = rule.selector || '';
  row.querySelector('.remove').addEventListener('click', () => { row.remove(); save(); });
  row.addEventListener('input', () => { validate(row); scheduleSave(); });
  tbody.append(row);
  validate(row);
  return row;
}

function validate(row) {
  const input = row.querySelector('input.selector');
  const err = row.querySelector('.err');
  const sel = input.value.trim();
  let message = '';
  if (sel) {
    try { document.createDocumentFragment().querySelector(sel); }
    catch { message = 'Not a valid CSS selector'; }
  }
  input.classList.toggle('invalid', !!message);
  err.textContent = message;
}

let timer;
function scheduleSave() {
  clearTimeout(timer);
  status.textContent = '';
  timer = setTimeout(save, 400);
}

async function save() {
  clearTimeout(timer);
  const rules = [...tbody.rows]
    .map((row) => ({
      site: row.querySelector('input.site').value.trim(),
      selector: row.querySelector('input.selector').value.trim(),
    }))
    .filter((r) => r.site || r.selector);
  await chrome.storage.sync.set({ rules });
  status.textContent = 'Saved';
}

document.getElementById('add').addEventListener('click', () => {
  addRow().querySelector('input.site').focus();
});

document.getElementById('open-shortcuts').addEventListener('click', () => {
  const page = navigator.userAgent.includes('Edg/') ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts';
  chrome.tabs.create({ url: page });
});

(async () => {
  const { rules = [] } = await chrome.storage.sync.get('rules');
  (rules.length ? rules : [{}]).forEach(addRow);

  const [cmd] = (await chrome.commands.getAll()).filter((c) => c.name === 'copy-final-url-from-page');
  const el = document.getElementById('shortcut');
  if (cmd?.shortcut) {
    el.replaceChildren(...cmd.shortcut.split('+').flatMap((k, i) => {
      const kbd = document.createElement('kbd');
      kbd.textContent = k;
      return i ? ['+', kbd] : [kbd];
    }));
  } else {
    el.textContent = 'your shortcut';
    document.getElementById('no-shortcut').hidden = false;
  }
})();
