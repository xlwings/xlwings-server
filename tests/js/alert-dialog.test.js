// Tests for xlAlert() in alerts/parent.js: the task pane side of book.app.alert().
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../xlwings_server/static/js/config.js", () => ({
  config: { appPath: "/app" },
}));

const DIALOG_MESSAGE = "dialogMessageReceived";
const DIALOG_EVENT = "dialogEventReceived";

// A fake Office.context.ui. Each displayDialogAsync call records a dialog that
// the test drives through message() / event() / fail().
function installOffice() {
  const dialogs = [];
  globalThis.window = { location: { origin: "https://example.com" } };
  globalThis.Office = {
    onReady: async () => ({ host: "Excel" }),
    AsyncResultStatus: { Succeeded: "succeeded", Failed: "failed" },
    EventType: {
      DialogMessageReceived: DIALOG_MESSAGE,
      DialogEventReceived: DIALOG_EVENT,
    },
    context: {
      platform: "Mac",
      ui: {
        displayDialogAsync: vi.fn((url, options, callback) => {
          const handlers = {};
          const dialog = {
            url: new URL(url),
            options,
            close: vi.fn(),
            addEventHandler: (type, handler) => {
              handlers[type] = handler;
            },
          };
          dialogs.push({
            dialog,
            open: () => callback({ status: "succeeded", value: dialog }),
            fail: (code) =>
              callback({
                status: "failed",
                error: { code, message: "nope" },
              }),
            message: (message) => handlers[DIALOG_MESSAGE]({ message }),
            event: (error) => handlers[DIALOG_EVENT]({ error }),
          });
        }),
      },
    },
  };
  return dialogs;
}

// Let the promise chain run until the next dialog is requested.
const tick = () => vi.advanceTimersByTimeAsync(0);
// The pause after a dialog closes, before the next one opens.
const CLOSE_COOLDOWN_MS = 1000;
const cooldown = () => vi.advanceTimersByTimeAsync(CLOSE_COOLDOWN_MS);

let xlAlert;
let dialogs;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  dialogs = installOffice();
  globalThis.callbacks = {};
  ({ xlAlert } =
    await import("../../xlwings_server/static/js/alerts/parent.js"));
});

afterEach(() => {
  delete globalThis.Office;
  delete globalThis.window;
  delete globalThis.callbacks;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("xlAlert", () => {
  it("opens the static dialog page and resolves with the pressed button", async () => {
    const result = xlAlert("Line 1\nLine 2", "Title", "yes_no", "info", "");
    await tick();
    const { dialog, open, message } = dialogs[0];
    expect(dialog.url.pathname).toBe("/app/xlwings/alert.html");
    expect(dialog.url.searchParams.get("prompt")).toBe("Line 1\nLine 2");
    expect(dialog.url.searchParams.get("title")).toBe("Title");
    expect(dialog.url.searchParams.get("buttons")).toBe("yes_no");
    expect(dialog.url.searchParams.get("mode")).toBe("info");
    open();
    message(JSON.stringify({ button: "no" }));
    await expect(result).resolves.toBe("no");
    expect(dialog.close).toHaveBeenCalledOnce();
  });

  it("passes Excel's light or dark theme to the dialog", async () => {
    for (const [background, expected] of [
      ["#1F1F1F", "dark"],
      ["#FFFFFF", "light"],
      ["#666666", "dark"],
      ["#C4C4C4", "light"],
      ["not a color", null],
      [undefined, null],
    ]) {
      Office.context.officeTheme =
        background === undefined
          ? undefined
          : { bodyBackgroundColor: background };
      const result = xlAlert("p", "t", "ok", "", "");
      await cooldown();
      const { dialog, open, event } = dialogs.at(-1);
      expect(dialog.url.searchParams.get("theme")).toBe(expected);
      open();
      event(12006);
      await result;
    }
  });

  it("keeps the first answer if the dialog sends several", async () => {
    const result = xlAlert("p", "t", "yes_no", "", "");
    await tick();
    dialogs[0].open();
    dialogs[0].message(JSON.stringify({ button: "yes" }));
    dialogs[0].message(JSON.stringify({ button: "no" }));
    await expect(result).resolves.toBe("yes");
    expect(dialogs[0].dialog.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["ok", "ok"],
    ["ok_cancel", "cancel"],
    ["yes_no_cancel", "cancel"],
    ["yes_no", null],
  ])("maps closing a %s alert with X to %s", async (buttons, expected) => {
    const result = xlAlert("p", "t", buttons, "", "");
    await tick();
    dialogs[0].open();
    dialogs[0].event(12006);
    await expect(result).resolves.toBe(expected);
    expect(dialogs[0].dialog.close).not.toHaveBeenCalled();
  });

  it("rejects when the dialog can't be opened", async () => {
    const result = xlAlert("p", "t", "ok", "", "");
    await tick();
    dialogs[0].fail(12004);
    await expect(result).rejects.toThrow(/Couldn't open the alert dialog/);
  });

  it("rejects when the dialog page can't load", async () => {
    const result = xlAlert("p", "t", "ok", "", "");
    await tick();
    dialogs[0].open();
    dialogs[0].event(12002);
    await expect(result).rejects.toThrow(/couldn't load its page/);
    expect(dialogs[0].dialog.close).toHaveBeenCalledOnce();
  });

  it.each(["not json", JSON.stringify({ button: "maybe" })])(
    "rejects a malformed message and closes the dialog: %s",
    async (message) => {
      const result = xlAlert("p", "t", "ok", "", "");
      await tick();
      dialogs[0].open();
      dialogs[0].message(message);
      await expect(result).rejects.toThrow(/Unexpected message/);
      expect(dialogs[0].dialog.close).toHaveBeenCalledOnce();
    },
  );

  it("waits for the open alert instead of closing it", async () => {
    const first = xlAlert("1", "t", "ok", "", "");
    const second = xlAlert("2", "t", "ok", "", "");
    await tick();
    expect(dialogs).toHaveLength(1);
    dialogs[0].open();
    dialogs[0].message(JSON.stringify({ button: "ok" }));
    await expect(first).resolves.toBe("ok");
    // The next dialog waits for the first one to finish closing.
    await tick();
    expect(dialogs).toHaveLength(1);
    await cooldown();
    expect(dialogs).toHaveLength(2);
    expect(dialogs[1].dialog.url.searchParams.get("prompt")).toBe("2");
    dialogs[1].open();
    dialogs[1].message(JSON.stringify({ button: "ok" }));
    await expect(second).resolves.toBe("ok");
  });

  it("opens the next alert after the first one fails", async () => {
    const first = xlAlert("1", "t", "ok", "", "");
    const second = xlAlert("2", "t", "ok_cancel", "", "");
    await tick();
    dialogs[0].fail(12004);
    await expect(first).rejects.toThrow();
    await tick();
    expect(dialogs).toHaveLength(2);
    dialogs[1].open();
    dialogs[1].message(JSON.stringify({ button: "cancel" }));
    await expect(second).resolves.toBe("cancel");
  });

  it("gives up when a dialog stays open", async () => {
    const result = xlAlert("p", "t", "ok", "", "");
    const rejected = expect(result).rejects.toThrow(/\[12007\]/);
    await tick();
    // Every attempt, including the retries, finds a dialog still open.
    for (let ix = 0; ix < 40 && ix < dialogs.length; ix++) {
      dialogs[ix].fail(12007);
      await vi.advanceTimersByTimeAsync(100);
    }
    await rejected;
    expect(dialogs).toHaveLength(31);
  });

  it("also pauses after a dialog that was closed with X", async () => {
    const first = xlAlert("1", "t", "ok", "", "");
    const second = xlAlert("2", "t", "ok", "", "");
    await tick();
    dialogs[0].open();
    dialogs[0].event(12006);
    await expect(first).resolves.toBe("ok");
    await tick();
    expect(dialogs).toHaveLength(1);
    await cooldown();
    expect(dialogs).toHaveLength(2);
    dialogs[1].open();
    dialogs[1].message(JSON.stringify({ button: "ok" }));
    await expect(second).resolves.toBe("ok");
  });

  it("calls a registered callback with the pressed button", async () => {
    globalThis.callbacks.myCallback = vi.fn();
    const result = xlAlert("p", "t", "yes_no", "", "myCallback");
    await tick();
    dialogs[0].open();
    dialogs[0].message(JSON.stringify({ button: "yes" }));
    await result;
    await tick();
    expect(globalThis.callbacks.myCallback).toHaveBeenCalledWith("yes");
  });

  it("isolates a throwing or missing callback from the result and the queue", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    globalThis.callbacks.boom = () => {
      throw new Error("callback failed");
    };
    const first = xlAlert("1", "t", "ok", "", "boom");
    const second = xlAlert("2", "t", "ok", "", "missing");
    const third = xlAlert("3", "t", "ok", "", "");
    for (const [ix, result] of [first, second, third].entries()) {
      await (ix === 0 ? tick() : cooldown());
      dialogs[ix].open();
      dialogs[ix].message(JSON.stringify({ button: "ok" }));
      await expect(result).resolves.toBe("ok");
    }
    await tick();
    expect(consoleError).toHaveBeenCalledTimes(2);
  });
});

// Office closes a dialog asynchronously: until it's gone, opening another one
// fails with 12007. This simulator models that instead of driving each call.
// The close takes longer than the pause, so the retry is what opens the dialog.
describe("xlAlert with asynchronous dialog closing", () => {
  const CLOSE_DELAY_MS = 1500;

  function installAsyncClosingOffice() {
    let active = null;
    const opened = [];
    globalThis.Office.context.ui.displayDialogAsync = vi.fn(
      (url, options, callback) => {
        if (active) {
          callback({
            status: "failed",
            error: { code: 12007, message: "A dialog is already open." },
          });
          return;
        }
        const handlers = {};
        const dialog = {
          url: new URL(url),
          addEventHandler: (type, handler) => {
            handlers[type] = handler;
          },
          close: vi.fn(() => {
            setTimeout(() => {
              if (active === dialog) active = null;
            }, CLOSE_DELAY_MS);
          }),
        };
        active = dialog;
        opened.push({
          dialog,
          press: (button) =>
            handlers[DIALOG_MESSAGE]({ message: JSON.stringify({ button }) }),
        });
        callback({ status: "succeeded", value: dialog });
      },
    );
    return opened;
  }

  it("opens consecutive alerts once the previous dialog has closed", async () => {
    const opened = installAsyncClosingOffice();
    const first = xlAlert("1", "t", "ok", "", "");
    const second = xlAlert("2", "t", "yes_no", "", "");
    await vi.advanceTimersByTimeAsync(0);
    opened[0].press("ok");
    await expect(first).resolves.toBe("ok");

    // After the pause, the first dialog is still closing: the second attempt
    // hits 12007 and is retried.
    await cooldown();
    expect(opened).toHaveLength(1);
    expect(Office.context.ui.displayDialogAsync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CLOSE_DELAY_MS - CLOSE_COOLDOWN_MS + 100);
    expect(opened).toHaveLength(2);
    expect(opened[1].dialog.url.searchParams.get("prompt")).toBe("2");
    opened[1].press("yes");
    await expect(second).resolves.toBe("yes");
  });
});
