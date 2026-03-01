const EXT_NAME = "FormPilot 2026";
const MSG = {
  PING: "FORMPILOT_PING",
  PONG: "FORMPILOT_PONG"
};

console.log(`[${EXT_NAME}] content script loaded`, { url: location.href });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  try {
    if (!message || !message.type) return;

    if (message.type === MSG.PING) {
      sendResponse({
        type: MSG.PONG,
        ok: true,
        from: "content",
        url: location.href,
        title: document.title
      });
      return true;
    }
  } catch (err) {
    console.error(`[${EXT_NAME}] content error`, err);
    sendResponse({ type: "ERROR", ok: false, error: String(err) });
    return true;
  }
});
