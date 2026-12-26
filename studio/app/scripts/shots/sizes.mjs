// The sizes every screen is shot at: Apple's in WebKit, the rest in Chromium. `touch`: used with a finger (44 px rule).
import { devices } from './browsers.mjs';

const IPHONE = devices['iPhone 13'].userAgent;
const IPAD = devices['iPad Pro 11'].userAgent;
const ANDROID = devices['Galaxy S8'].userAgent.replace(/SM-G950U/, 'Pixel 8');
const phone = (engine, width, height, userAgent) => ({ width, height, engine, touch: true, isMobile: true, scale: 2, ...(userAgent ? { userAgent } : {}) });
const pad = (width, height) => ({ width, height, engine: 'webkit', touch: true, isMobile: true, scale: 1, userAgent: IPAD });
const computer = (width, height) => ({ width, height, engine: 'chromium', touch: false, isMobile: false, scale: 1 });

const SIZES = [
  phone('webkit', 320, 568, IPHONE), phone('chromium', 360, 800, ANDROID), phone('webkit', 375, 667, IPHONE), phone('webkit', 390, 844, IPHONE), phone('webkit', 430, 932, IPHONE), phone('webkit', 844, 390, IPHONE),
  { ...phone('chromium', 673, 841, ANDROID), scale: 1 },   // a foldable, open
  pad(744, 1133), pad(820, 1180), pad(1024, 1366), pad(1180, 820), pad(1366, 1024),
  computer(1280, 720), computer(1440, 900), computer(1536, 864), computer(1920, 1080), computer(2560, 1440),
];
/** Light and dark here; light everywhere else. */
const BOTH = new Set(['390x844', '820x1180', '1440x900']);

export const LOOKS = SIZES.flatMap((s) => {
  const size = `${s.width}x${s.height}`;
  return [{ ...s, size, id: size, theme: 'light' }, ...(BOTH.has(size) ? [{ ...s, size, id: `${size}-dark`, theme: 'dark' }] : [])];
});
