export function deviceInfo() {
  return { ua: navigator.userAgent.slice(0, 200), platform: (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform, app: "web-0.1", online: navigator.onLine };
}
