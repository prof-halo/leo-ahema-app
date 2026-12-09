import { Capacitor } from "@capacitor/core";

/**
 * Saves a generated file (PDF, Excel) on every platform:
 * - browsers and the Windows app: normal download;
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
