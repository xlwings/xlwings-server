// Shared by parent.js (task pane) and dialog.js (dialog page).

const BUTTON_SETS = {
  ok: ["ok"],
  ok_cancel: ["ok", "cancel"],
  yes_no: ["yes", "no"],
  yes_no_cancel: ["yes", "no", "cancel"],
};

export const BUTTON_LABELS = {
  ok: "OK",
  cancel: "Cancel",
  yes: "Yes",
  no: "No",
};

// The buttons that `book.app.alert(buttons=...)` shows, in display order.
// xlwings validates `buttons` in Python; anything else that arrives here, e.g.
// from an older xlwings or a direct `xlwings.alert()` call, shows an OK button.
export function alertButtons(buttons) {
  return BUTTON_SETS[String(buttons ?? "").toLowerCase()] ?? BUTTON_SETS.ok;
}

// The value of closing the dialog without a button (X or Escape), as with
// `MsgBox`: Cancel if there is one, OK for an OK-only alert, else none.
export function dismissValue(names) {
  if (names.includes("cancel")) return "cancel";
  if (names.length === 1 && names[0] === "ok") return "ok";
  return null;
}
