export interface PtzSupport {
  pan: boolean;
  tilt: boolean;
  zoom: boolean;
}

/** Whether the browser knows the pan/tilt/zoom constraints at all (not whether the camera has them). */
export function getPtzSupport(): PtzSupport {
  let supported: Record<string, boolean | undefined> = {};
  try {
    supported = (navigator.mediaDevices?.getSupportedConstraints?.() ?? {}) as Record<
      string,
      boolean | undefined
    >;
  } catch {
    // ignore
  }
  return { pan: !!supported.pan, tilt: !!supported.tilt, zoom: !!supported.zoom };
}

export function browserSupportsPanTilt(s: PtzSupport): boolean {
  return s.pan || s.tilt;
}

export interface BasicEnv {
  browser: string;
  os: string;
  userAgent: string;
  secureContext: boolean;
}

export function parseUserAgent(ua: string): { browser: string; os: string } {
  let m: RegExpMatchArray | null;
  let browser = 'Unknown browser';
  if ((m = ua.match(/Edg\/([\d.]+)/))) browser = `Edge ${m[1]}`;
  else if ((m = ua.match(/OPR\/([\d.]+)/))) browser = `Opera ${m[1]}`;
  else if ((m = ua.match(/Firefox\/([\d.]+)/))) browser = `Firefox ${m[1]}`;
  else if ((m = ua.match(/Chrome\/([\d.]+)/))) browser = `Chrome ${m[1]}`;
  else if ((m = ua.match(/Version\/([\d.]+).*Safari/))) browser = `Safari ${m[1]}`;

  let os = 'Unknown OS';
  if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if ((m = ua.match(/Mac OS X ([\d_]+)/))) os = `macOS ${m[1].replace(/_/g, '.')}`;
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Linux/.test(ua)) os = 'Linux';
  return { browser, os };
}

export function basicEnv(): BasicEnv {
  const ua = navigator.userAgent;
  return { ...parseUserAgent(ua), userAgent: ua, secureContext: window.isSecureContext };
}

interface UADataValues {
  platform?: string;
  platformVersion?: string;
  fullVersionList?: { brand: string; version: string }[];
}
interface NavigatorUAData {
  getHighEntropyValues(hints: string[]): Promise<UADataValues>;
}

/**
 * Better browser/OS names via User-Agent Client Hints (Chromium only). The UA string
 * is frozen (it always says macOS 10.15.7 and doesn't tell Windows 10 from 11).
 */
export async function detailedEnv(): Promise<Partial<BasicEnv>> {
  const uaData = (navigator as Navigator & { userAgentData?: NavigatorUAData }).userAgentData;
  if (!uaData?.getHighEntropyValues) return {};
  try {
    const v = await uaData.getHighEntropyValues(['platform', 'platformVersion', 'fullVersionList']);
    const out: Partial<BasicEnv> = {};
    const brands = (v.fullVersionList ?? []).filter((b) => !/not.?a.?brand/i.test(b.brand));
    const preferred =
      brands.find((b) => /Edge|Opera|Brave/i.test(b.brand)) ??
      brands.find((b) => b.brand === 'Google Chrome') ??
      brands.find((b) => b.brand !== 'Chromium') ??
      brands[0];
    if (preferred) out.browser = `${preferred.brand} ${preferred.version}`;

    const major = parseInt(v.platformVersion ?? '', 10);
    if (v.platform === 'Windows') {
      out.os = Number.isFinite(major) ? (major >= 13 ? 'Windows 11' : 'Windows 10') : 'Windows';
      out.os += v.platformVersion ? ` (platform ${v.platformVersion})` : '';
    } else if (v.platform === 'macOS') {
      out.os = v.platformVersion ? `macOS ${v.platformVersion}` : 'macOS';
    } else if (v.platform) {
      out.os = v.platformVersion ? `${v.platform} ${v.platformVersion}` : v.platform;
    }
    return out;
  } catch {
    return {};
  }
}

export function isMac(os: string): boolean {
  return /mac/i.test(os);
}
