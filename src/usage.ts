/**
 * Anonymous totals: that the app was opened, that a lesson was finished and how long, which skills were mastered.
 * Each is one count under a fixed name on the server. Nothing identifies the person, no cookie or id is kept on
 * the device, and nothing is sent when the browser says Do Not Track or Global Privacy Control.
 */
export interface Count {
  event: string;
  detail?: string;
  /** A number to add up as well, such as seconds practised. */
  value?: number;
}

const refused = () => navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

export function report(items: Count[]): void {
  // A dev server has no API, and a refusal is a refusal.
  if (!import.meta.env.PROD || refused() || !items.length) return;
  try {
    fetch('/api/event', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: items.slice(0, 8) }) }).catch(() => {});
  } catch {
    // Counting is never allowed to get in the way.
  }
}
