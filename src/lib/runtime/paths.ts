import "server-only";

import path from "node:path";

/**
 * Single-container runtime layout. Every mutable byte lives under one data root
 * so the compose file can bind-mount a single directory and operators can
 * inspect or back it up directly.
 *
 * The default is `./data` under the working directory, not the container path
 * `/data`: `path.resolve("/data")` resolves against the current drive on
 * Windows, which silently wrote local dev data to `G:\data`. Containers always
 * set STORYBLOOM_DATA_DIR explicitly (Dockerfile and docker-compose.yaml point
 * it at the bind-mounted `/data`), so this default only affects local runs.
 */
const DEFAULT_DATA_ROOT = path.join(process.cwd(), "data");

function configured(value: string | undefined) {
  const normalized = value?.trim();
  return normalized || null;
}

export function getDataRoot() {
  return path.resolve(configured(process.env.STORYBLOOM_DATA_DIR) || DEFAULT_DATA_ROOT);
}

export function getDatabasePath() {
  return path.resolve(
    configured(process.env.STORYBLOOM_DB_PATH) ||
      path.join(getDataRoot(), "db", "storybloom.sqlite"),
  );
}

export function getMediaRoot() {
  return path.resolve(
    configured(process.env.STORYBLOOM_MEDIA_DIR) ||
      path.join(getDataRoot(), "media"),
  );
}

export function getRuntimeLockPath() {
  return path.join(getDataRoot(), "db", "instance.lock");
}

export type DataDirectoryLayout = {
  dataRoot: string;
  databasePath: string;
  mediaRoot: string;
  databaseDirectory: string;
  lockPath: string;
};

export function getDataDirectoryLayout(): DataDirectoryLayout {
  const databasePath = getDatabasePath();
  const mediaRoot = getMediaRoot();
  return {
    dataRoot: getDataRoot(),
    databasePath,
    databaseDirectory: path.dirname(databasePath),
    mediaRoot,
    lockPath: getRuntimeLockPath(),
  };
}