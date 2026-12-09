import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "app.leoahema.staff",
  appName: "Leo-Ahema",
  webDir: "dist",
  android: { allowMixedContent: false },
  // The app shows the live website, so screen changes reach phones without reinstalling.
  // Only native changes (Wi-Fi clock-in, geofence) need a new APK.
  server: { url: "https://leo-ahema-ventures.pages.dev", cleartext: false },
};
export default config;
