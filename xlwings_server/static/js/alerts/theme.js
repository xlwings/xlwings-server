// Loaded as a classic script at the top of the alert dialog's <head>, so the
// theme applies before the dialog renders: Excel's theme as passed by
// parent.js or, if Excel doesn't report one, the system setting.
(function () {
  let theme = new URLSearchParams(window.location.search).get("theme");
  if (theme !== "light" && theme !== "dark") {
    theme = window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  document.documentElement.setAttribute("data-bs-theme", theme);
})();
