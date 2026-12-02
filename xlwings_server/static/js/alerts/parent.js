// https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins

import { config } from "../config.js";
import { alertButtons, dismissValue } from "./buttons.js";

// Office allows one dialog at a time (error 12007), so alerts wait for the
// previous one. The tail never rejects: a failed alert mustn't block the next.
let queue = Promise.resolve();

// Office closes a dialog asynchronously, so opening the next one right after
// `dialog.close()` can still fail with 12007 ("a dialog is already open"):
// https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-best-practices#opening-another-dialog-immediately-after-closing-one
const DIALOG_ALREADY_OPEN = 12007;
const OPEN_RETRY_DELAY_MS = 100;
const OPEN_RETRIES = 30;
// A dialog opened right after another one closed may not receive the button
// click on Excel for Mac (office-js#3582), even if opening succeeds. Microsoft's
// sample waits 1 s after `dialog.close()` before opening the next dialog.
const CLOSE_COOLDOWN_MS = 1000;
let lastClosedAt = null;

/**
 * Show an alert in an Office dialog, the counterpart of VBA's `MsgBox`.
 *
 * Resolves with the pressed button ("ok", "cancel", "yes" or "no"), or with
 * null if the dialog was closed on an alert without OK or Cancel. Rejects if
 * the dialog can't be opened.
 *
 * `callback` is the name of a function registered with `registerCallback()`;
 * it is called with the pressed button.
 */
export function xlAlert(prompt, title, buttons, mode, callback) {
  const run = queue.then(() => showDialog(prompt, title, buttons, mode));
  queue = run.catch(() => {});
  if (callback) {
    run.then(
      (button) => invokeCallback(callback, button),
      () => {},
    );
  }
  return run;
}

function invokeCallback(name, button) {
  if (button == null) return;
  const callback = globalThis.callbacks?.[name];
  if (typeof callback !== "function") {
    console.error(
      `Didn't find callback '${name}'! Make sure to run xlwings.registerCallback(${name}) before calling runPython.`,
    );
    return;
  }
  // A throwing or rejecting callback is logged; it can't affect the alert.
  Promise.resolve()
    .then(() => callback(button))
    .catch((error) => console.error(error));
}

function dialogSize() {
  // Percentages of the screen
  const platform = Office.context.platform?.toString();
  if (platform === "OfficeOnline") return { width: 28, height: 36 };
  if (platform === "PC") return { width: 28, height: 40 }; // wider min width
  return { width: 32, height: 30 };
}

function dialogErrorMessage(code) {
  switch (code) {
    case 12002:
      return "The alert dialog couldn't load its page.";
    case 12003:
      return "The alert dialog requires HTTPS.";
    default:
      return `The alert dialog failed with error ${code}.`;
  }
}

// "dark" or "light" from Excel's Office theme, or null if Excel doesn't report
// it, so the dialog matches Excel rather than the task pane's own theme.
function excelTheme() {
  const color = Office.context.officeTheme?.bodyBackgroundColor;
  const hex =
    typeof color === "string" && color.trim().match(/^#([0-9a-f]{6})$/i);
  if (!hex) return null;
  const [r, g, b] = [0, 2, 4].map((ix) => {
    const value = parseInt(hex[1].slice(ix, ix + 2), 16) / 255;
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.5 ? "dark" : "light";
}

async function showDialog(prompt, title, buttons, mode) {
  await Office.onReady();
  if (lastClosedAt !== null) {
    const wait = lastClosedAt + CLOSE_COOLDOWN_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  const names = alertButtons(buttons);
  const url = new URL(
    `${config.appPath}/xlwings/alert.html`,
    window.location.origin,
  );
  const params = new URLSearchParams({
    prompt: prompt == null ? "" : String(prompt),
    title: title == null ? "" : String(title),
    buttons: buttons == null ? "" : String(buttons),
    mode: mode == null ? "" : String(mode),
  });
  const theme = excelTheme();
  if (theme) params.set("theme", theme);
  url.search = params.toString();

  return new Promise((resolve, reject) => {
    let dialog = null;
    let settled = false;
    // Every outcome ends here exactly once, and closes the dialog before the
    // next alert in the queue can open one.
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      if (dialog) {
        lastClosedAt = Date.now();
        try {
          dialog.close();
        } catch (error) {
          console.error(error);
        }
        dialog = null;
      }
      fn(value);
    };

    const open = (retriesLeft) =>
      Office.context.ui.displayDialogAsync(
        url.href,
        { ...dialogSize(), displayInIframe: true },
        (asyncResult) => onOpened(asyncResult, retriesLeft),
      );

    const onOpened = (asyncResult, retriesLeft) => {
      if (asyncResult.status === Office.AsyncResultStatus.Failed) {
        const { message, code } = asyncResult.error;
        if (code === DIALOG_ALREADY_OPEN && retriesLeft > 0) {
          setTimeout(() => open(retriesLeft - 1), OPEN_RETRY_DELAY_MS);
          return;
        }
        settle(
          reject,
          new Error(`Couldn't open the alert dialog: ${message} [${code}]`),
        );
        return;
      }
      dialog = asyncResult.value;
      dialog.addEventHandler(Office.EventType.DialogMessageReceived, (arg) => {
        let button;
        try {
          button = JSON.parse(arg.message).button;
        } catch {
          button = undefined;
        }
        if (names.includes(button)) {
          settle(resolve, button);
        } else {
          settle(
            reject,
            new Error(
              `Unexpected message from the alert dialog: ${arg.message}`,
            ),
          );
        }
      });
      dialog.addEventHandler(Office.EventType.DialogEventReceived, (arg) => {
        if (arg.error === 12006) {
          // Closed by the user: Office has already closed it.
          lastClosedAt = Date.now();
          dialog = null;
          settle(resolve, dismissValue(names));
        } else {
          settle(reject, new Error(dialogErrorMessage(arg.error)));
        }
      });
    };

    open(OPEN_RETRIES);
  });
}
