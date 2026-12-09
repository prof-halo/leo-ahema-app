// Windows app for Leo-Ahema Ventures. It opens the live website in its own window,
// so every screen update arrives automatically; reinstall only for a new installer version.
const { app, BrowserWindow, shell, Menu } = require("electron");

const HOME = "https://leo-ahema-ventures.pages.dev/";
const isOurs = (url) => url.startsWith(HOME) || url.startsWith("blob:") || url.startsWith("data:") || url === "about:blank";

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 380, minHeight: 560,
    title: "Leo-Ahema Ventures", backgroundColor: "#0b2545", autoHideMenuBar: true,
    icon: __dirname + "/icon.png",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  Menu.setApplicationMenu(null);
  win.loadURL(HOME);

  // Links to other sites (GitHub download, WhatsApp, maps) open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    shell.openExternal(url); return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!isOurs(url)) { e.preventDefault(); shell.openExternal(url); } });

  // F5 / Ctrl+R reloads, Ctrl+Shift+I opens developer tools for troubleshooting.
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F5" || (input.control && input.key.toLowerCase() === "r")) { win.webContents.reload(); e.preventDefault(); }
    if (input.control && input.shift && input.key.toLowerCase() === "i") { win.webContents.toggleDevTools(); e.preventDefault(); }
  });

  // Offline page instead of a blank window.
  win.webContents.on("did-fail-load", (_e, code, _desc, url) => {
    if (code === -3 || !url.startsWith(HOME)) return; // -3 = aborted
    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      `<body style="font-family:Segoe UI,sans-serif;background:#0b2545;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">
       <div><h2>No internet connection</h2><p>Leo-Ahema Ventures needs the internet. Check your connection, then try again.</p>
       <button onclick="location.href='${HOME}'" style="padding:10px 18px;border:0;border-radius:10px;background:#d4a017;font-weight:600;cursor:pointer">Try again</button></div></body>`));
  });
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
