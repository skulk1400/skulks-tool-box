/** Activates a freshly deployed STB PWA service worker, then reloads once on controllerchange. */
export async function applyPwaUpdate(): Promise<'reloading' | 'unsupported'> {
  if (!('serviceWorker' in navigator)) {
    window.location.reload();
    return 'unsupported';
  }
  let reloaded = false;
  const reloadOnce = () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.update();
      registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
      if (!registration.waiting && registration.active) {
        // sw.js already calls skipWaiting()+clients.claim() on install; give a new worker a beat to take over.
        window.setTimeout(reloadOnce, 2500);
        return 'reloading';
      }
    }
  } catch {
    // Fall through to a plain network reload.
  }
  window.setTimeout(reloadOnce, 1200);
  return 'reloading';
}
