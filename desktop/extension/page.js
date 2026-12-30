(() => {
  const azure = /^https:\/\/(dev\.azure\.com|[^/]+\.visualstudio\.com)$/i;
  if ([location.origin, ...location.ancestorOrigins].some((origin) => azure.test(origin))) return;

  // A page that is open while the extension is replaced gets this script again, next to the one that lost its extension.
  globalThis.adoPocket?.abort();
  globalThis.adoPocket = new AbortController();
  const { signal } = globalThis.adoPocket;

  let shown = [];
  const learn = (patterns = []) => {
    shown = patterns.map((pattern) => new RegExp(pattern, 'i'));
  };
  chrome.storage.local.get('patterns').then(({ patterns }) => learn(patterns));
  chrome.storage.onChanged.addListener(({ patterns }) => patterns && learn(patterns.newValue));

  const isLink = (node) => node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement;

  const open = async (link) => {
    const opened = await chrome.runtime.sendMessage(link.href).catch(() => false);
    if (!opened) link.click();
  };

  addEventListener(
    'click',
    (event) => {
      if (
        !event.isTrusted ||
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.composedPath().find(isLink);
      if (!link || link.isContentEditable || link.hasAttribute('download')) return;
      if (!chrome.runtime?.id || !shown.some((pattern) => pattern.test(link.href))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      open(link);
    },
    { capture: true, signal },
  );
})();
