/* No Chrome MV3 a API chrome.* já devolve Promise: a mesma interface do browser.* do Firefox. */
if (typeof globalThis.browser === 'undefined') globalThis.browser = chrome;
