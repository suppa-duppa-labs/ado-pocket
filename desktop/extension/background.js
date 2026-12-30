const HELPER = 'io.github.suppa_duppa_labs.ado_pocket';
const waiting = new Map();
let helper;
let reached = false;
let asked = 0;

function connect() {
  if (helper) return;
  helper = chrome.runtime.connectNative(HELPER);
  helper.onMessage.addListener(hear);
  helper.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    helper = undefined;
    if (reached) setTimeout(connect, 2000);
    reached = false;
    for (const answer of waiting.values()) answer(false);
    waiting.clear();
    chrome.storage.local.set({ patterns: [] });
  });
}

async function hear({ id, opened, removed, patterns }) {
  if (id) {
    waiting.get(id)?.(opened);
    waiting.delete(id);
  } else if (removed) {
    chrome.management.uninstallSelf();
  } else {
    await chrome.storage.local.set({ patterns });
    if (!reached) await reachOpenPages();
    reached = true;
    const onDisk = await fetch(chrome.runtime.getURL('manifest.json')).then((file) => file.json());
    if (onDisk.version !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  }
}

// Pages that were open before the extension was installed, updated or switched on have no script that works.
async function reachOpenPages() {
  for (const { id } of await chrome.tabs.query({}))
    chrome.scripting
      .executeScript({ target: { tabId: id, allFrames: true }, files: ['page.js'], injectImmediately: true })
      .catch(() => {});
}

chrome.runtime.onMessage.addListener((url, _, answer) => {
  connect();
  asked += 1;
  waiting.set(asked, answer);
  helper.postMessage({ id: asked, url });
  return true;
});

chrome.runtime.onStartup.addListener(connect);
chrome.tabs.onActivated.addListener(connect);
connect();
