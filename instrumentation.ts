export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NODE_ENV === "development") {
      const { startZoomSync } = await import("./lib/zoom/dev-sync");
      await startZoomSync();
    }
  }
}
