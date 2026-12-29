const themeStorageKey = "newStyleTheme";

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0c1424" : "#f6f8fc";
  const toggle = document.querySelector("#theme-toggle");
  if (toggle) {
    toggle.setAttribute("aria-label", dark ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    toggle.querySelector(".theme-icon").textContent = dark ? "☀" : "☾";
    toggle.querySelector(".theme-label").textContent = dark ? "Modo claro" : "Modo oscuro";
  }
}

let savedTheme;
try {
  savedTheme = localStorage.getItem(themeStorageKey);
} catch (error) {
  console.warn("No se pudo recuperar la preferencia de apariencia:", error);
}
applyTheme(savedTheme);

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(document.documentElement.dataset.theme);
  document.querySelector("#theme-toggle").addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(theme);
    try {
      localStorage.setItem(themeStorageKey, theme);
    } catch (error) {
      console.warn("No se pudo guardar la preferencia de apariencia:", error);
    }
  });
});

window.addEventListener("storage", (event) => {
  if (event.key === themeStorageKey) applyTheme(event.newValue);
});
