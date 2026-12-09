// Windows app for Leo-Ahema Ventures. It opens the live website in its own window,
// so every screen update arrives automatically; reinstall only for a new installer version.
const { app, BrowserWindow, shell, Menu, Tray, ipcMain, nativeImage, session, net } = require("electron");
const path = require("path");

const HOME = "https://leo-ahema-ventures.pages.dev/";
const isOurs = (url) => url.startsWith(HOME) || url.startsWith("blob:") || url.startsWith("data:") || url === "about:blank";

if (!app.requestSingleInstanceLock()) { app.quit(); }
// Windows needs this id (same as the installer's appId) to show pop-up notifications.
app.setAppUserModelId("app.leoahema.desktop");
// Lets the website know it is inside the Windows app (it then shows its own pop-ups instead of web push).
app.userAgentFallback = app.userAgentFallback + " LeoAhemaDesktop/" + app.getVersion();

let tray = null;
let quitting = false;
function show() { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 380, minHeight: 560,
    title: "Leo-Ahema Ventures", backgroundColor: "#0b2545", autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.png"),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, preload: path.join(__dirname, "preload.js") },
  });
  // Closing the window keeps the app running in the tray so notifications still pop up.
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  Menu.setApplicationMenu(null);
  win.loadURL(HOME);

  // Links to other sites (GitHub download, WhatsApp, maps) open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    shell.openExternal(url); return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!isOurs(url)) { e.preventDefault(); shell.openExternal(url); } });

  // Payslips, receipts and reports: save to Downloads and open the file when it's done.
  win.webContents.session.on("will-download", (_e, item) => {
    const fs = require("fs");
    const dir = app.getPath("downloads"); const ext = path.extname(item.getFilename()); const base = path.basename(item.getFilename(), ext);
    let file = path.join(dir, item.getFilename()); let n = 1;
    while (fs.existsSync(file)) file = path.join(dir, `${base} (${n++})${ext}`);
    item.setSavePath(file);
    item.once("done", (_ev, state) => { if (state === "completed") shell.openPath(file); });
  });

  // F5 / Ctrl+R reloads, Ctrl+Shift+I opens developer tools for troubleshooting.
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F5" || (input.control && input.key.toLowerCase() === "r")) { win.webContents.reload(); e.preventDefault(); }
    if (input.control && input.shift && input.key.toLowerCase() === "i") { win.webContents.toggleDevTools(); e.preventDefault(); }
  });

  // Offline page instead of a blank window, but only when the main page really can't load.
  // Brief hiccups during a refresh are retried automatically first.
  let retries = 0;
  win.webContents.on("did-finish-load", () => { if (win.webContents.getURL().startsWith(HOME)) retries = 0; });
  win.webContents.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !url.startsWith(HOME)) return; // -3 = aborted (normal during a reload)
    if (retries < 3) { retries++; setTimeout(() => { if (!win.isDestroyed()) win.loadURL(url); }, 800 * retries); return; }
    retries = 0;
    const offline = !net.isOnline();
    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      `<body style="font-family:Segoe UI,sans-serif;background:#0b2545;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">
       <div><h2>${offline ? "No internet connection" : "Couldn't open Leo-Ahema Ventures"}</h2>
       <p>${offline ? "Leo-Ahema Ventures needs the internet. Check your connection, then try again." : "The page didn't load. Please try again."}</p>
       <p style="opacity:.6;font-size:12px">${String(desc).replace(/[<>&]/g, "")} (${code})</p>
       <button onclick="location.href='${HOME}'" style="padding:10px 18px;border:0;border-radius:10px;background:#d4a017;font-weight:600;cursor:pointer">Try again</button></div>
       <script>addEventListener("online", () => { location.href = "${HOME}"; });</script></body>`));
  });
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "icon.png")).resize({ width: 16, height: 16 }));
  tray.setToolTip("Leo-Ahema Ventures");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Leo-Ahema Ventures", click: show },
    { label: "Start when Windows starts", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--hidden"] }) },
    { type: "separator" },
    { label: "Quit (stop notifications)", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", show);
}

ipcMain.on("focus-window", show);
app.on("second-instance", show);
app.on("before-quit", () => { quitting = true; });
app.whenReady().then(async () => {
  // Always load the newest screens: drop the website's offline copy (service worker + cache) on every start.
  try { await session.defaultSession.clearStorageData({ storages: ["serviceworkers", "cachestorage"] }); } catch {}
  // Refresh (F5 / Ctrl+R) always fetches the page from the internet, never a stale offline copy.
  try { await session.defaultSession.clearCache(); } catch {}
  // First run: start with Windows (minimised to the tray) so notifications arrive; can be turned off in the tray menu.
  const fs = require("fs"); const flag = path.join(app.getPath("userData"), "first-run-done");
  if (!fs.existsSync(flag)) { app.setLoginItemSettings({ openAtLogin: true, args: ["--hidden"] }); try { fs.writeFileSync(flag, "1"); } catch {} }
  createWindow(); createTray();
  if (process.argv.includes("--hidden")) win.hide();
});
app.on("window-all-closed", () => { /* stay in the tray */ });
