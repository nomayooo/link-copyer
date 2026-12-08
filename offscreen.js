// Offscreen document: the only place a Manifest V3 extension can write to the
// clipboard without a visible page. navigator.clipboard needs a focused
// document, so this uses a textarea and execCommand('copy') instead.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg.type !== 'copy') return;
  const box = document.getElementById('clip');
  box.value = msg.text;
  box.select();
  const ok = document.execCommand('copy');
  box.value = '';
  sendResponse({ ok });
});
