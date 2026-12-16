export function machineName(userAgent = navigator.userAgent): string {
  const os = /Mac/.test(userAgent) ? "Mac" : /Windows/.test(userAgent) ? "Windows" : /Linux/.test(userAgent) ? "Linux" : /CrOS/.test(userAgent) ? "ChromeOS" : "Device";
  return `${os}-${Math.random().toString(36).slice(2, 6)}`;
}
