# Link Copyer

A small Edge/Chrome extension that copies the **final** address a link leads
to after its redirects, shorteners, link gates or Cloudflare checks.

Your own browser does the work: the extension opens the link in a background
tab, waits until the address stops changing, copies it, and closes the tab.
It needs no FlareSolverr or other server.

## Install (Edge)

1. Download this folder (or clone the repository).
2. Open `edge://extensions`.
3. Turn on **Developer mode** (bottom left).
4. Click **Load unpacked** and pick the folder that contains `manifest.json`.

In Chrome, use `chrome://extensions` and the same steps (Developer mode is at
the top right).

## Use

- **Right-click a link → Copy final URL.**
- **Click the toolbar button** to do the same for the current tab's address.

### Keyboard shortcut with a CSS selector

Press **Ctrl+Shift+C** on a page. The extension finds the link on that page
matching the CSS selector you set for the site, then copies its final address
the same way.

Set the selectors on the options page: right-click the toolbar button →
**Options** (or **Extension options**). Add one rule per site, for example:

| Site | CSS selector |
| --- | --- |
| `supjav.com` | `a.btn-download` |
| *(empty)* | `a[href*="download"]` |

- A rule with an empty **Site** applies to every site without a rule of its own.
- `example.com` also covers its subdomains, such as `www.example.com`.
- If the selector matches a button, image or text instead of a link, the
  nearest link around or inside it is used, or else its `data-href` /
  `data-url` attribute.
- If more than one element matches, the first one on the page is used.

To find a selector: right-click the link → **Inspect**, then right-click the
highlighted element in DevTools → **Copy** → **Copy selector**.

**If Ctrl+Shift+C doesn't work:** the browser uses that key for Inspect
element and won't give it to an extension by default. Open
`edge://extensions/shortcuts` (or **Change shortcut** in the options), click
the pencil next to *Find the link on this page...*, and press Ctrl+Shift+C or
any other keys. If you chose a key you'd rather not lose, pick another.

While a link is being resolved, a box in the bottom-right corner of the page
says **Finding final URL…** (and the toolbar button shows `…`). When it's
done, the box shows what was copied. Click it to close it early. On pages
where the extension can't show the box, such as `edge://` pages, a Windows
notification is shown instead:

| Message | Meaning |
| --- | --- |
| Final URL copied | The link redirected and settled on a page. |
| Copied (link did not redirect) | The link already was the final address. |
| Download URL copied (download cancelled) | The chain ended in a file. Its address was copied and the download was stopped. |
| Copied last URL (page still changing after 20 s) | The page kept redirecting. The last address it reached was copied. |
| Copied last URL (the page closed itself) | The page closed its own tab. |

## How it decides the link is "final"

- **The link left its starting site** (for example `site-a.com` →
  `site-b.com`): the address is copied **0.5 seconds** after it arrives,
  without waiting for the page to load. Subdomains count as the same site.
- **Still on the same site**: the page has finished loading and its address
  has not changed for **3 seconds**. This catches delayed and JavaScript
  redirects.
- While a Cloudflare "Just a moment..." page is showing, it keeps waiting.
- If the page opens a new tab or popup, the extension follows that one.
- After **20 seconds** it stops and copies the last address it saw.

You can change the timings at the top of `background.js` (`SETTLE_MS`,
`LEFT_SITE_SETTLE_MS` and `TIMEOUT_MS`), then click the reload icon on the extension's card.

## Limits

- If a Cloudflare check asks you to tick a box, nobody can tick it in a hidden
  tab, so you get the challenge page's address after 20 seconds. Open the link
  normally once to pass the check, then try again.
- Link gates that need you to click a button ("Continue", "Get link") stop at
  that page, since nothing clicks it.
- A chain that crosses sites and then redirects again with JavaScript (for
  example a shortener on one site that leads to an "interstitial" page on
  another) stops at that second site. Raise `LEFT_SITE_SETTLE_MS` if this
  happens to you.
- Sites that open a popup with no click are usually stopped by the browser's
  popup blocker, so that popup isn't followed.

## Files

- `manifest.json`: extension manifest (Manifest V3).
- `background.js`: the context menu, shortcut, redirect tracking and downloads handling.
- `options.html`, `options.js`: the options page with the CSS selector rules.
- `offscreen.html`, `offscreen.js`: a hidden page for writing to the clipboard,
  which Manifest V3 requires.
- `icons/`: toolbar and notification icons.
