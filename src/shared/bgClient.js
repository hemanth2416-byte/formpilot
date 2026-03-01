export async function bgRequest(action, payload = {}) {
  return await chrome.runtime.sendMessage({
    type: "FP_BG",
    action,
    payload
  });
}
