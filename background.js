import { EXT_NAME, MSG } from "./shared/constants.js";

chrome.runtime.onInstalled.addListener(() => {
  console.log(`[${EXT_NAME}] installed`);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  try {
    if (!message || !message.type) return;

    if (message.type === MSG.PING) {
      const url = sender?.tab?.url || "unknown";
      console.log(`[${EXT_NAME}] PING from tab: ${url}`);
      sendResponse({ type: MSG.PONG, ok: true, from: "background" });
      return true;
    }
  } catch (err) {
    console.error(`[${EXT_NAME}] background error`, err);
    sendResponse({ type: "ERROR", ok: false, error: String(err) });
    return true;
  }
});
