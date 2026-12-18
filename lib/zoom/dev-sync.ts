export async function startZoomSync() {
  if (process.env.NODE_ENV !== "development" ||
      process.env.APP_ENV !== "development" || process.env.ZOOM_DIRECT_ENABLED !== "true") return;
  const { resolveDatabaseTargets, isSameDatabase } = await import("@/lib/db/resolve-database-env.mjs");
  const target = resolveDatabaseTargets();
  if (target.useProd || !target.pooled || isSameDatabase(target.pooled, process.env.DATABASE_URL_PROD)) return;
  const dev = globalThis as typeof globalThis & {
    zoomSyncTimer?: NodeJS.Timeout; zoomReminderTimer?: NodeJS.Timeout; zoomAccessTimer?: NodeJS.Timeout;
  };
  if (!dev.zoomAccessTimer) {
    const { syncZoomAccess } = await import("./access");
    const tick = async () => {
      try {
        const { failed } = await syncZoomAccess();
        if (failed) console.warn("Accesos Zoom por reintentar", failed);
      } catch {
        console.warn("No se pudo revisar el acceso anticipado a Zoom.");
      } finally {
        // Appointments have minute precision. Align to the next minute instead of server uptime.
        dev.zoomAccessTimer = setTimeout(tick, 60_000 - Date.now() % 60_000);
        dev.zoomAccessTimer.unref();
      }
    };
    dev.zoomAccessTimer = setTimeout(tick, 0);
    dev.zoomAccessTimer.unref();
  }
  if (!dev.zoomReminderTimer) {
    const { sendDueZoomReminders } = await import("./reminders");
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const { failed } = await sendDueZoomReminders();
        if (failed) console.warn("Recordatorios Zoom por reintentar", failed);
      } catch {
        console.warn("No se pudieron revisar los recordatorios de Zoom.");
      } finally {
        busy = false;
      }
    };
    dev.zoomReminderTimer = setInterval(tick, 60_000);
    dev.zoomReminderTimer.unref();
    console.info("Recordatorios de Zoom en desarrollo activos cada minuto.");
    void tick();
  }
  if (dev.zoomSyncTimer) return;
  const { syncZoomMeetings } = await import("@/lib/zoom/sync");
  let running = false;
  dev.zoomSyncTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const { failed } = await syncZoomMeetings();
      if (failed) console.warn("Reuniones Zoom pendientes de sincronizar", failed);
    } catch {
      console.warn("No se pudo sincronizar Zoom. Se reintentará en el próximo ciclo.");
    } finally {
      running = false;
    }
  }, 5 * 60_000);
  dev.zoomSyncTimer.unref();
  console.info("Sincronización de Zoom en desarrollo activa cada 5 minutos.");
}
