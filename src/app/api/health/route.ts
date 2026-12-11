import { NextResponse } from "next/server";

import { getDataDirectoryLayout } from "@/lib/runtime/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CheckResult = { ok: boolean; detail?: string };

async function checkDataDirectoryWritable(directory: string): Promise<CheckResult> {
  const { mkdir, writeFile, rm } = await import("node:fs/promises");
  const path = await import("node:path");
  const probe = path.join(directory, `.health-${process.pid}-${Date.now()}`);
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(probe, "ok", { mode: 0o600 });
    await rm(probe, { force: true });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail: `data directory is not writable: ${directory} (${(error as Error).message})`,
    };
  }
}

async function checkDatabaseOpenable(databasePath: string): Promise<CheckResult> {
  try {
    const Database = (await import("better-sqlite3")).default;
    const db = new Database(databasePath);
    try {
      db.pragma("journal_mode = WAL");
      db.prepare("select 1 as ok").get();
    } finally {
      db.close();
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail: `database is not openable: ${databasePath} (${(error as Error).message})`,
    };
  }
}

async function checkMediaDirectoryListable(mediaRoot: string): Promise<CheckResult> {
  const { mkdir, readdir } = await import("node:fs/promises");
  try {
    await mkdir(mediaRoot, { recursive: true, mode: 0o700 });
    await readdir(mediaRoot);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail: `media directory is not listable: ${mediaRoot} (${(error as Error).message})`,
    };
  }
}

export async function GET() {
  const layout = getDataDirectoryLayout();
  const [dataDirectory, database, media] = await Promise.all([
    checkDataDirectoryWritable(layout.databaseDirectory),
    checkDatabaseOpenable(layout.databasePath),
    checkMediaDirectoryListable(layout.mediaRoot),
  ]);

  const checks = {
    dataDirectoryWritable: dataDirectory,
    databaseOpenable: database,
    mediaDirectoryListable: media,
  };
  const ok = Object.values(checks).every((check) => check.ok);

  return NextResponse.json(
    {
      ok,
      runtime: "self-host",
      pid: process.pid,
      checks,
    },
    { status: ok ? 200 : 503 },
  );
}