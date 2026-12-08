// Link Copyer: open a link in a background tab, let the browser follow every
// redirect (and pass any Cloudflare check), then copy where it ends up.

const SETTLE_MS = 3000;   // same site: URL must stay unchanged this long after the page loads
const LEFT_SITE_SETTLE_MS = 500; // other site: URL must stay unchanged this long (page load not needed)
const TIMEOUT_MS = 20000; // give up waiting after this and copy the last URL seen
const POLL_MS = 100;

// Titles of Cloudflare "checking your browser" pages. While one of these is
// showing, the URL looks stable but the real redirect hasn't happened yet.
const CHALLENGE_TITLES = [
  /just a moment/i,
  /attention required/i,
  /checking your browser/i,
  /one more step/i,
  /un instant/i,
  /einen moment/i,
  /un momento/i,
  /um momento/i,
  /een moment/i,
];

const MENU_ID = 'copy-final-url';
const SHORTCUT_NOTICE_ID = 'shortcut-not-set';
const jobs = new Set();

const isWebUrl = (url) => /^https?:\/\//i.test(url || '');

// ---- Entry points ----------------------------------------------------------

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_ID, title: 'Copy final URL', contexts: ['link'] });
  });
  // The browser silently refuses a default shortcut it already uses itself
  // (Ctrl+Shift+C is Inspect element), so say so instead of failing quietly.
  const cmd = (await chrome.commands.getAll()).find((c) => c.name === 'copy-final-url-from-page');
  if (cmd && !cmd.shortcut) {
    chrome.notifications.create(SHORTCUT_NOTICE_ID, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'Link Copyer: no keyboard shortcut set',
      message: 'The browser kept Ctrl+Shift+C for itself. Click here to choose a shortcut and set your CSS selectors.',
    });
  }
});

chrome.notifications.onClicked.addListener((id) => {
  if (id === SHORTCUT_NOTICE_ID) chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === MENU_ID) run(info.linkUrl);
});

chrome.action.onClicked.addListener((tab) => run(tab.url));

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'copy-final-url-from-page') return;
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  runFromSelector(tab);
});

// ---- Shortcut: find the link with the site's CSS selector -------------------

async function runFromSelector(tab) {
  if (!tab?.id || !isWebUrl(tab.url)) {
    notify('Nothing to copy here', 'The shortcut works on web pages only.');
    return;
  }
  const rule = await ruleFor(tab.url);
  if (!rule) {
    notify('No CSS selector for this site',
      `Add one for ${new URL(tab.url).hostname} in the extension's options.`);
    return;
  }
  let found;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: findHref,
      args: [rule.selector],
    });
    found = res?.result;
  } catch (err) {
    notify('Could not read this page', String(err?.message || err));
    return;
  }
  if (!found?.href) {
    notify('Selector found no link', found?.error || 'No result from the page.');
    return;
  }
  run(found.href);
}

// The first rule whose site matches the page wins; a rule with no site
// applies to every site that has no rule of its own.
async function ruleFor(url) {
  const { rules = [] } = await chrome.storage.sync.get('rules');
  const host = new URL(url).hostname.toLowerCase();
  const usable = rules.filter((r) => r.selector?.trim());
  const matches = (site) => {
    const s = normalizeSite(site);
    return host === s || host.endsWith('.' + s);
  };
  return usable.find((r) => normalizeSite(r.site) && matches(r.site))
    || usable.find((r) => !normalizeSite(r.site))
    || null;
}

function normalizeSite(site) {
  return (site || '').trim().toLowerCase()
    .replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/, '').replace(/^www\./, '');
}

// Runs inside the page, so it must not use anything from this file.
function findHref(selector) {
  let el;
  try {
    el = document.querySelector(selector);
  } catch {
    return { error: `"${selector}" is not a valid CSS selector.` };
  }
  if (!el) return { error: `Nothing on this page matches "${selector}".` };
  const link = el.matches('a[href], area[href]') ? el
    : el.closest('a[href]') || el.querySelector('a[href]');
  if (link) return { href: link.href };
  const raw = el.getAttribute('href') || el.dataset.href || el.dataset.url;
  if (raw) return { href: new URL(raw, document.baseURI).href };
  return { error: `"${selector}" matched a <${el.tagName.toLowerCase()}> with no link in or around it.` };
}

async function run(url) {
  if (!isWebUrl(url)) {
    notify('Not a web link', String(url || 'No address found'));
    return;
  }
  updateBadge(1);
  try {
    const result = await resolveFinalUrl(url);
    await copyToClipboard(result.url);
    notify(titleFor(result, url), result.url);
  } catch (err) {
    notify('Could not copy final URL', String(err?.message || err));
  } finally {
    updateBadge(-1);
  }
}

function titleFor(result, startUrl) {
  switch (result.reason) {
    case 'download': return 'Download URL copied (download cancelled)';
    case 'timeout':  return 'Copied last URL (page still changing after 20 s)';
    case 'closed':   return 'Copied last URL (the page closed itself)';
    default:
      return result.url === startUrl ? 'Copied (link did not redirect)' : 'Final URL copied';
  }
}

// ---- Resolving -------------------------------------------------------------

// Resolves to { url, reason } where reason is 'settled', 'timeout',
// 'download' or 'closed'.
async function resolveFinalUrl(startUrl) {
  const now = Date.now();
  const job = {
    startUrl,
    url: startUrl,
    tabs: new Set(),        // every tab this job opened or that was opened from it
    current: null,          // the tab being followed
    seen: new Set([startUrl]), // every URL the chain touched (for matching downloads)
    startSite: siteOf(startUrl),
    started: now,
    quietSince: now,     // last time the URL changed or the page was busy
    urlChangedAt: now,   // last time the URL changed
    done: false,
  };

  const result = new Promise((resolve) => {
    job.finish = (reason, url = job.url) => {
      if (job.done) return;
      job.done = true;
      clearInterval(job.timer);
      jobs.delete(job);
      for (const id of job.tabs) chrome.tabs.remove(id).catch(() => {});
      resolve({ url, reason });
    };
  });

  jobs.add(job);
  try {
    const tab = await chrome.tabs.create({ url: startUrl, active: false });
    job.tabs.add(tab.id);
    if (job.current === null) job.current = tab.id;
  } catch (err) {
    jobs.delete(job);
    throw err;
  }
  if (!job.done) job.timer = setInterval(() => poll(job), POLL_MS);
  return result;
}

async function poll(job) {
  if (job.done) return;
  const now = Date.now();

  let tab = null;
  try { tab = await chrome.tabs.get(job.current); } catch { /* tab gone */ }
  if (job.done) return;
  if (!tab) {
    // onRemoved normally handles this; this is a fallback.
    job.tabs.delete(job.current);
    const next = [...job.tabs].pop();
    if (next === undefined) return job.finish('closed');
    job.current = next;
    job.quietSince = now;
    return;
  }

  if (isWebUrl(tab.url) && tab.url !== job.url) {
    job.url = tab.url;
    job.seen.add(tab.url);
    job.quietSince = now;
    job.urlChangedAt = now;
  }
  const challenge = isChallengePage(tab);
  if (tab.status !== 'complete' || challenge) job.quietSince = now;

  // Once the link has left its starting site, the redirect has happened:
  // copy it without waiting for the new page to finish loading.
  const leftSite = !challenge && siteOf(job.url) !== job.startSite;
  if (leftSite && now - job.urlChangedAt >= LEFT_SITE_SETTLE_MS) return job.finish('settled');

  if (now - job.quietSince >= SETTLE_MS) return job.finish('settled');
  if (now - job.started >= TIMEOUT_MS) return job.finish('timeout');
}

// Rough "registrable domain": sub.example.com and www.example.com both give
// example.com, and a.example.co.uk gives example.co.uk.
function siteOf(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ''; }
  if (/^[\d.]+$|:/.test(host)) return host; // IP address
  const parts = host.split('.');
  const n = parts.length >= 3 && parts.at(-1).length === 2
    && /^(co|com|net|org|gov|edu|ac|ne|or)$/.test(parts.at(-2)) ? 3 : 2;
  return parts.slice(-n).join('.');
}

function isChallengePage(tab) {
  if (/\/cdn-cgi\/challenge-platform\/|[?&]__cf_chl_/i.test(tab.url || '')) return true;
  return CHALLENGE_TITLES.some((re) => re.test(tab.title || ''));
}

function jobForTab(tabId) {
  for (const job of jobs) if (job.tabs.has(tabId)) return job;
  return null;
}

// Record every URL the chain navigates to, including server redirect hops
// that never show up as the tab's address.
chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId === 0) jobForTab(d.tabId)?.seen.add(d.url);
});
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId === 0) jobForTab(d.tabId)?.seen.add(d.url);
});

// The page opened a new tab or popup (window.open, target=_blank): follow it.
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => {
  const job = jobForTab(d.sourceTabId);
  if (!job || job.done) return;
  job.tabs.add(d.tabId);
  job.current = d.tabId;
  if (isWebUrl(d.url)) {
    job.url = d.url;
    job.seen.add(d.url);
  }
  job.quietSince = job.urlChangedAt = Date.now();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const job = jobForTab(tabId);
  if (!job || job.done) return;
  job.tabs.delete(tabId);
  if (job.current !== tabId) return;
  const next = [...job.tabs].pop();
  if (next === undefined) return job.finish('closed');
  job.current = next;
  job.quietSince = Date.now();
});

// The chain ended in a file: copy the download's address and cancel it.
chrome.downloads.onCreated.addListener((item) => {
  const job = [...jobs].reverse().find((j) => !j.done && downloadBelongsTo(item, j));
  if (!job) return;
  chrome.downloads.cancel(item.id)
    .then(() => chrome.downloads.erase({ id: item.id }))
    .catch(() => {});
  job.finish('download', item.finalUrl || item.url);
});

function downloadBelongsTo(item, job) {
  if (job.seen.has(item.url) || job.seen.has(item.finalUrl)) return true;
  if (!item.referrer) return false;
  if (job.seen.has(item.referrer)) return true;
  try {
    const ref = new URL(item.referrer).origin;
    return [...job.seen].some((u) => { try { return new URL(u).origin === ref; } catch { return false; } });
  } catch {
    return false;
  }
}

// ---- Clipboard, notifications, badge ---------------------------------------

async function copyToClipboard(text) {
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['CLIPBOARD'],
      justification: 'Copy the resolved URL to the clipboard',
    });
  } catch (err) {
    if (!/single offscreen/i.test(err?.message || '')) throw err;
  }
  const reply = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'copy', text });
  if (!reply?.ok) throw new Error('The browser refused to write to the clipboard');
}

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message: message.length > 300 ? message.slice(0, 297) + '...' : message,
  });
}

let active = 0;
function updateBadge(delta) {
  active = Math.max(0, active + delta);
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  chrome.action.setBadgeText({ text: active ? '…' : '' });
}
