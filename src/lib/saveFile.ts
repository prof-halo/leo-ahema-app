import { Capacitor } from "@capacitor/core";

/**
 * Saves a generated file (PDF, Excel) on every platform:
 * - iPhone/iPad (Safari and the Home Screen app, where downloads of generated files fail): the share sheet
 *   (Save to Files, Print, WhatsApp...), with a tap-to-open fallback;
 * - other browsers and the Windows app: normal download;
 * - the Android app (its web view cannot download generated files): writes it to the phone and opens the
 *   share sheet; older app builds without that get a private 10-minute download link opened in Chrome;
 * - Android browsers: normal download plus a tap-to-share/open backup bar.
 */
export async function saveFile(blob: Blob, name: string): Promise<void> {
  if (Capacitor.isNativePlatform()) return nativeSave(blob, name);
  if (isIOS()) return iosSave(blob, name);
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 10_000);
  // Phone browsers (Chrome on Android, the Home Screen app) sometimes drop a download silently:
  // offer a tap to share or open it as a backup.
  if (/Android/i.test(navigator.userAgent)) readyPrompt(new File([blob], name, { type: blob.type || "application/octet-stream" }), name);
}

/** Android app: save to the phone and open the share sheet; if that isn't possible (older app builds), open a private download link in Chrome. */
async function nativeSave(blob: Blob, name: string) {
  if (Capacitor.isPluginAvailable("Filesystem") && Capacitor.isPluginAvailable("Share")) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
      const data = await blobToBase64(blob);
      const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache });
      try { await Share.share({ title: name, files: [uri], dialogTitle: "Open or save " + name }); }
      catch (e) { if (/cancel/i.test(String((e as Error)?.message ?? e))) return; throw e; }
      return;
    } catch (e) { console.warn("Native save failed, using a download link", e); }
  }
  await cloudLink(blob, name);
}

/** Uploads the file to the user's own private folder and opens a 10-minute download link (the app hands it to Chrome). */
async function cloudLink(blob: Blob, name: string) {
  const { supabase } = await import("./supabase");
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Please sign in again, then retry.");
  const dir = u.user.id;
  const old = await supabase.storage.from("downloads").list(dir, { limit: 100 });
  if (old.data?.length) await supabase.storage.from("downloads").remove(old.data.map((f) => `${dir}/${f.name}`));
  const path = `${dir}/${Date.now()}-${name.replace(/[^\w.-]+/g, "_")}`;
  const up = await supabase.storage.from("downloads").upload(path, blob, { contentType: blob.type || "application/octet-stream", upsert: true });
  if (up.error) throw new Error("Could not prepare the download (" + up.error.message + "). Update the app from App & updates, or open the website in Chrome.");
  const { data, error } = await supabase.storage.from("downloads").createSignedUrl(path, 600, { download: name });
  if (error || !data) throw new Error("Could not prepare the download link. Please try again.");
  location.href = data.signedUrl;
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
