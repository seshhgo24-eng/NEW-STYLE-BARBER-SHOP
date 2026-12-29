const installGuide = document.querySelector("#install-guide");
const installButton = document.querySelector("#install-button");
const installStatus = document.querySelector("#install-status");
let deferredInstallPrompt = null;

if (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true) {
  installGuide.hidden = true;
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installButton.hidden = false;
});

installButton.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  installButton.hidden = true;
  installStatus.textContent = "";
  try {
    await prompt.prompt();
    const result = await prompt.userChoice;
    if (result.outcome === "dismissed") {
      installStatus.textContent = "Puedes instalarla más tarde desde el menú de tu navegador.";
    }
  } catch (error) {
    console.error("No se pudo abrir la instalación:", error);
    installStatus.textContent = "No se pudo abrir la instalación. Usa el menú de tu navegador.";
  }
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installGuide.hidden = true;
});

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch((error) => {
    console.error("No se pudo preparar la aplicación para instalar:", error);
    installStatus.textContent = "No se pudo preparar la instalación. Recarga la página e inténtalo de nuevo.";
  });
} else if (!window.isSecureContext) {
  installStatus.textContent = "Para instalarla en tu teléfono, la página debe publicarse con HTTPS.";
}
