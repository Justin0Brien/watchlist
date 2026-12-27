import { useEffect } from "react";
export function applyAppearance() {
  let preference = "auto";
  try {
    preference = JSON.parse(
      localStorage.getItem("watchlist.appearance") ?? '"auto"',
    );
  } catch {}
  const theme =
    preference === "light" || preference === "dark"
      ? preference
      : matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#0f181d" : "#f2f7f8");
}
export function useAppearance() {
  useEffect(() => {
    applyAppearance();
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", applyAppearance);
    window.addEventListener("storage", applyAppearance);
    window.addEventListener("watchlist-appearance", applyAppearance);
    return () => {
      media.removeEventListener("change", applyAppearance);
      window.removeEventListener("storage", applyAppearance);
      window.removeEventListener("watchlist-appearance", applyAppearance);
    };
  }, []);
}
