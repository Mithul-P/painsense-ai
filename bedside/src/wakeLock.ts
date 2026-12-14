// Keeps the phone screen on while monitoring (Screen Wake Lock API). The browser drops the lock
// whenever the page is hidden, so it is asked for again each time the page becomes visible.

let lock: WakeLockSentinel | null = null;

export async function keepScreenAwake(): Promise<boolean> {
  if (!("wakeLock" in navigator)) return false;
  const request = async () => {
    try {
      lock = await navigator.wakeLock.request("screen");
    } catch (err) {
      console.warn("Wake lock refused", err);
    }
  };
  await request();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (!lock || lock.released)) void request();
  });
  return lock !== null;
}
