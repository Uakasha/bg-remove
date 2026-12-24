export interface DeviceEnvInput {
  userAgent?: string;
  platform?: string;
  mobileUaData?: boolean;
  hasTouch?: boolean;
  screenWidth?: number;
  innerWidth?: number;
  saveData?: boolean;
  effectiveType?: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

const MOBILE_UA_REGEX =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i;

/**
 * Determines whether the current browser/worker environment is a mobile or
 * constrained-resource device. On any such device, BiRefNet MUST NEVER be
 * auto-loaded; ORMBG q8 WASM is always used by default.
 *
 * Matches if ANY of the following hold:
 * - Mobile UA (or userAgentData.mobile / iPadOS desktop-mode touch Mac)
 * - Touch device with screen/viewport width <= 820px
 * - navigator.connection.saveData is enabled
 * - navigator.connection.effectiveType is 'slow-2g', '2g', or '3g'
 * - navigator.deviceMemory <= 4 GB
 * - navigator.hardwareConcurrency <= 4 cores
 */
export function isMobileOrSlowDevice(override?: DeviceEnvInput): boolean {
  const nav =
    typeof globalThis !== 'undefined' && 'navigator' in globalThis
      ? (globalThis.navigator as Navigator & {
          userAgentData?: { mobile?: boolean };
          deviceMemory?: number;
          connection?: { saveData?: boolean; effectiveType?: string };
        })
      : undefined;

  const win =
    typeof globalThis !== 'undefined' && 'window' in globalThis
      ? (globalThis.window as Window & typeof globalThis)
      : undefined;

  const ua = override?.userAgent ?? nav?.userAgent ?? '';
  const platform = override?.platform ?? nav?.platform ?? '';
  const mobileUaData = override?.mobileUaData ?? nav?.userAgentData?.mobile;
  const maxTouchPoints = nav?.maxTouchPoints ?? 0;

  if (mobileUaData === true || MOBILE_UA_REGEX.test(ua)) {
    return true;
  }

  // iPadOS Safari defaults to Macintosh UA while reporting multi-touch
  if (platform === 'MacIntel' && maxTouchPoints > 1) {
    return true;
  }

  const hasTouch =
    override?.hasTouch ??
    Boolean(
      win &&
        ('ontouchstart' in win ||
          maxTouchPoints > 0 ||
          win.matchMedia?.('(pointer: coarse)')?.matches)
    );

  const screenW = override?.screenWidth ?? win?.screen?.width;
  const innerW = override?.innerWidth ?? win?.innerWidth;
  const widthCandidates = [screenW, innerW].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  const minWidth = widthCandidates.length > 0 ? Math.min(...widthCandidates) : Infinity;

  if (hasTouch && minWidth <= 820) {
    return true;
  }

  const saveData = override?.saveData ?? nav?.connection?.saveData;
  if (saveData === true) {
    return true;
  }

  const effectiveType = String(
    override?.effectiveType ?? nav?.connection?.effectiveType ?? ''
  )
    .trim()
    .toLowerCase();
  if (effectiveType === 'slow-2g' || effectiveType === '2g' || effectiveType === '3g') {
    return true;
  }

  const deviceMemory = override?.deviceMemory ?? nav?.deviceMemory;
  if (typeof deviceMemory === 'number' && Number.isFinite(deviceMemory) && deviceMemory <= 4) {
    return true;
  }

  const hardwareConcurrency = override?.hardwareConcurrency ?? nav?.hardwareConcurrency;
  if (
    typeof hardwareConcurrency === 'number' &&
    Number.isFinite(hardwareConcurrency) &&
    hardwareConcurrency > 0 &&
    hardwareConcurrency <= 4
  ) {
    return true;
  }

  return false;
}
