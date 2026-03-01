const TRIGGER_ID = "__formpilot_floating_trigger__";

export function injectFloatingTrigger(onClick) {
  if (document.getElementById(TRIGGER_ID)) return;

  const btn = document.createElement("button");
  btn.id = TRIGGER_ID;
  btn.type = "button";
  btn.title = "FormPilot";

  btn.style.cssText = `
    position: fixed;
    bottom: 18px;
    right: 18px;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    border: none;
    padding: 0;
    cursor: pointer;
    background: #1b1435;
    box-shadow: 0 10px 30px rgba(0,0,0,0.35);
    z-index: 2147483646;
    display: flex;
    align-items: center;
    justify-content: center;
  `;

  const img = document.createElement("img");
  img.src = chrome.runtime.getURL("assets/icon48.png");
  img.alt = "FormPilot";
  img.style.width = "36px";
  img.style.height = "36px";
  img.style.pointerEvents = "none";

  btn.appendChild(img);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick?.();
  });

  document.body.appendChild(btn);
}
