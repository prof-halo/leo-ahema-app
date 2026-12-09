import { Capacitor } from "@capacitor/core";

/**
 * Saves a generated file (PDF, Excel) on every platform:
 * - iPhone/iPad (Safari and the Home Screen app, where downloads of generated files fail): the share sheet
 *   (Save to Files, Print, WhatsApp...), with a tap-to-open fallback;
 * - other browsers and the Windows app: normal download;
 * - the Android app (its web view cannot download generated files): writes it to the phone,
 *   then opens the share sheet so it can be opened, saved to Files/Drive, or sent on WhatsApp.
 */
export async function saveFile(blob: Blob, name: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    if (!Capacitor.isPluginAvailable("Filesystem") || !Capacitor.isPluginAvailable("Share"))
      throw new Error("This version of the app can't save files. Update it from the menu: App & updates. Or open the website in Chrome.");
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
    const data = await blobToBase64(blob);
    const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache });
    await Share.share({ title: name, files: [uri], dialogTitle: "Open or save " + name });
    return;
  }
  if (isIOS()) return iosSave(blob, name);
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 10_000);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] ?? "");
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

async function iosSave(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if ((e as Error).name === "AbortError") return; /* needs a fresh tap: fall through to the button */ }
  }
  readyPrompt(file, name);
}

/** "Your file is ready" bar: tapping it is a fresh user gesture, which iPhones require before sharing/opening a file. */
function readyPrompt(file: File, name: string) {
  document.getElementById("file-ready")?.remove();
  const url = URL.createObjectURL(file);
  const bar = document.createElement("div");
  bar.id = "file-ready"; bar.className = "file-ready";
  const label = document.createElement("span"); label.textContent = `${name} is ready.`;
  const share = document.createElement("button"); share.className = "btn"; share.textContent = "Save or share";
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  share.onclick = async () => {
    if (nav.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); close(); return; } catch (e) { if ((e as Error).name === "AbortError") return; } }
    window.open(url, "_blank") ?? (location.href = url);
  };
  const open = document.createElement("a"); open.className = "btn secondary"; open.textContent = "Open"; open.href = url; open.target = "_blank"; open.rel = "noopener";
  const x = document.createElement("button"); x.className = "btn secondary"; x.textContent = "✕"; x.setAttribute("aria-label", "Close");
  const close = () => { bar.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); };
  x.onclick = close;
  bar.append(label, share, open, x);
  document.body.appendChild(bar);
}
