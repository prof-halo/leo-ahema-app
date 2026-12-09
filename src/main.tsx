import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./lib/auth";
import App from "./App";
import "./styles.css";
import { registerSW } from "virtual:pwa-register";
import { Capacitor } from "@capacitor/core";

// Phones and browsers: offline copy + push alerts via the service worker.
// Windows app and Android app: no service worker at all (they use their own pop-ups / clock-in), so a refresh
// always loads straight from the internet instead of a half-updated offline copy.
if (/LeoAhemaDesktop|Electron\//.test(navigator.userAgent) || Capacitor.isNativePlatform()) {
  void navigator.serviceWorker?.getRegistrations?.().then((rs) => rs.forEach((r) => void r.unregister()));
} else {
  registerSW({ immediate: true });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
