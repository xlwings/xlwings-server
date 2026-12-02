// Runs inside the dialog that parent.js opens. The parameters come from the
// query string and are only ever rendered as text.

import { alertButtons, BUTTON_LABELS, dismissValue } from "./buttons.js";

const params = new URLSearchParams(window.location.search);
const names = alertButtons(params.get("buttons"));
const mode = params.get("mode");

document.title = params.get("title") || "";
document.getElementById("xlwings-alert-title").textContent =
  params.get("title") || "";
document.getElementById("xlwings-alert-prompt").textContent =
  params.get("prompt") || "";
if (mode === "info" || mode === "critical") {
  document
    .getElementById(`xlwings-alert-icon-${mode}`)
    .removeAttribute("hidden");
}

const buttonBar = document.getElementById("xlwings-alert-buttons");
const buttonElements = names.map((name, ix) => {
  const button = document.createElement("button");
  button.type = "button";
  button.id = name;
  button.textContent = BUTTON_LABELS[name];
  // Bootstrap classes, plus the standalone ones for when Bootstrap is disabled
  button.className =
    ix === 0
      ? "btn btn-primary btn-xl-alert xlwings-alert-btn xlwings-alert-btn-primary"
      : "btn btn-outline-secondary btn-xl-alert xlwings-alert-btn";
  button.disabled = true;
  buttonBar.append(button);
  return button;
});

// No one-shot guard: parent.js settles on the first message and closes the
// dialog, and if a message is lost (office-js#3582), clicking again resends it.
function send(button) {
  Office.context.ui.messageParent(JSON.stringify({ button }));
}

await Office.onReady();
for (const button of buttonElements) {
  button.disabled = false;
  button.addEventListener("click", () => send(button.id));
}
buttonElements[0].focus();

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    const value = dismissValue(names);
    if (value) send(value);
  }
});
