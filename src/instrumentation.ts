/**
 * Runs once per server process.
 *
 * Background AI tasks live in SQLite but execute inside the process that
 * started them, so a restart leaves rows behind that would otherwise look
 * "generating" forever. Sweeping here (and not on first request) means the
 * honesty cost is paid at boot, before anyone can look at the page.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { applyStoredSettings } = await import("@/lib/admin/app-settings");
      applyStoredSettings();
    } catch (error) {
      console.error("[settings] startup settings overlay failed", error);
    }
    try {
      const { recoverInterruptedAiTasks } = await import(
        "@/lib/ai-tasks/interrupted-recovery"
      );
      const { pruneFinishedAiTasks } = await import(
        "@/lib/ai-tasks/ai-task-store"
      );
      const swept = recoverInterruptedAiTasks();
      pruneFinishedAiTasks();
      if (swept > 0) {
        console.info(`[ai-tasks] ${swept} interrupted task(s) marked failed`);
      }
    } catch (error) {
      // Never let startup reconciliation stop the server: the pages it would fix
      // are already visible as pending, which is what the user sees anyway.
      console.error("[ai-tasks] startup reconciliation failed", error);
    }
    try {
      const { migrateDraftImagesToFiles } = await import("@/lib/drafts/draft-image-migration");
      const migrated = await migrateDraftImagesToFiles();
      if (migrated > 0) {
        console.info(`[drafts] migrated ${migrated} draft image record(s) to files`);
      }
    } catch (error) {
      console.error("[drafts] draft image migration failed", error);
    }
    try {
      const { startMediaSweepSchedule } = await import("@/lib/drafts/media-sweep");
      startMediaSweepSchedule();
    } catch (error) {
      console.error("[media-sweep] scheduler setup failed", error);
    }
    try {
      // fontconfig reads FONTCONFIG_FILE once, before the first render; writing
      // the shared file here makes uploaded fonts visible to PDF export without
      // an extra container flag.
      const { prepareFontconfig } = await import("@/lib/fonts/font-fontconfig");
      prepareFontconfig();
    } catch (error) {
      console.error("[fonts] fontconfig setup failed", error);
    }
  }
}
