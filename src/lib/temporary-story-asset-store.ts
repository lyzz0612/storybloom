import "server-only";

import crypto from "node:crypto";
import { constants as fsConstants, promises as fs } from "node:fs";
import path from "node:path";
import { getMediaRoot as mediaRoot } from "@/lib/runtime/paths";

/**
 * Temporary story assets for the single-container deployment.
 *
 * Bytes and metadata both live on the local disk under
 * `<mediaRoot>/story-generation-assets/`: `<assetId>.<ext>` holds the image and
 * `<assetId>.json` holds owner, lease, revision and expiry. This is correct only
 * while one replica runs (docker/boot.cjs holds the data directory lock), so
 * the in-process per-asset mutation queue is the only serialization needed.
 */

const TEMPORARY_ASSET_VERSION = 1 as const;
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;
const MAX_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_CONFIGURABLE_IMAGE_BYTES = 16 * 1024 * 1024;
const ORPHAN_GRACE_MS = 5 * 60 * 1000;
const MAX_GRANTED_PRINCIPALS = 4;
const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const ASSET_ID_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const STORY_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const ATTEMPT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SAFE_STATIC_PATH_PATTERN = /^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/;
const DEMO_SVG_MARKER = "StoryBloom%20Demo";

export const TEMPORARY_STORY_ASSET_URL_PREFIX = "/api/story-assets/";

export type TemporaryStoryAssetContentType =
  | "image/jpeg"
  | "image/png"
  | "image/webp";

export type TemporaryStoryAssetPrincipal = {
  type: "user" | "anonymous";
  id: string;
};

export type TemporaryStoryAssetState = "pending" | "committed";

type TemporaryStoryAssetExtension = "jpg" | "png" | "webp";

type TemporaryStoryAssetMetadata = {
  version: typeof TEMPORARY_ASSET_VERSION;
  revision: number;
  assetId: string;
  storyId: string;
  page: number;
  attemptId?: string;
  principalHash: string;
  leaseHash: string;
  grantedPrincipalHashes: string[];
  state: TemporaryStoryAssetState;
  contentType: TemporaryStoryAssetContentType;
  extension: TemporaryStoryAssetExtension;
  byteSize: number;
  sha256: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
};

export type TemporaryStoryAssetCapabilities = {
  bytesBackend: "local-file";
  metadataBackend: "local-file";
  localFile: true;
  redisMetadataConfigured: false;
  shared: true;
  configurationReady: true;
  productionVerified: false;
  /** @deprecated Alias for configurationReady. */
  productionReady: true;
  reason: null;
};

export type StoredTemporaryStoryAsset = {
  kind: "stored";
  assetId: string;
  lease: string;
  imageUrl: string;
  storyId: string;
  page: number;
  state: "pending";
  contentType: TemporaryStoryAssetContentType;
  byteSize: number;
  sha256: string;
  createdAt: number;
  expiresAt: number;
};

export type PassthroughTemporaryStoryAsset = {
  kind: "passthrough";
  imageUrl: string;
  reason: "demo-svg" | "static-path";
};

export type PutTemporaryStoryAssetResult =
  | StoredTemporaryStoryAsset
  | PassthroughTemporaryStoryAsset;

export type ReadTemporaryStoryAssetResult = {
  assetId: string;
  storyId: string;
  page: number;
  attemptId?: string;
  state: TemporaryStoryAssetState;
  contentType: TemporaryStoryAssetContentType;
  byteSize: number;
  sha256: string;
  etag: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  bytes: Buffer;
};

export type TemporaryStoryAssetSweepResult = {
  deletedExpiredAssets: number;
  deletedOrphans: number;
  deletedTemporaryFiles: number;
  cleanupFailures: number;
};

export type TemporaryStoryAssetErrorCode =
  | "TEMP_ASSET_INVALID_SOURCE"
  | "TEMP_ASSET_INVALID_INPUT"
  | "TEMP_ASSET_STORAGE_UNAVAILABLE"
  | "TEMP_ASSET_STORAGE_NOT_DURABLE";

export class TemporaryStoryAssetError extends Error {
  readonly code: TemporaryStoryAssetErrorCode;

  constructor(code: TemporaryStoryAssetErrorCode, message: string) {
    super(message);
    this.name = "TemporaryStoryAssetError";
    this.code = code;
  }
}

const assetMutationQueues = new Map<string, Promise<unknown>>();

export function getTemporaryStoryAssetCapabilities(): TemporaryStoryAssetCapabilities {
  return {
    bytesBackend: "local-file",
    metadataBackend: "local-file",
    localFile: true,
    redisMetadataConfigured: false,
    shared: true,
    configurationReady: true,
    productionVerified: false,
    productionReady: true,
    reason: null,
  };
}

/** Kept for callers; the local disk backend is always durable on one replica. */
export function requireDurableTemporaryStoryAssetStorage() {}

function getPositiveIntegerEnvironmentValue(
  name: string,
  fallback: number,
  maximum: number,
) {
  const configured = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(configured) && configured > 0
    ? Math.min(configured, maximum)
    : fallback;
}

export function getTemporaryStoryAssetLimits() {
  return {
    ttlSeconds: getPositiveIntegerEnvironmentValue(
      "STORYBLOOM_TEMP_ASSET_TTL_SECONDS",
      DEFAULT_TTL_SECONDS,
      MAX_TTL_SECONDS,
    ),
    maxImageBytes: getPositiveIntegerEnvironmentValue(
      "STORYBLOOM_TEMP_ASSET_MAX_BYTES",
      DEFAULT_MAX_IMAGE_BYTES,
      MAX_CONFIGURABLE_IMAGE_BYTES,
    ),
  };
}

function getTemporaryStoryAssetDirectory() {
  const configured = process.env.STORYBLOOM_TEMP_ASSET_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.join(mediaRoot(), "story-generation-assets");
}

function validateAssetId(assetId: string) {
  const normalized = assetId.trim();
  return ASSET_ID_PATTERN.test(normalized) ? normalized : null;
}

function validateStoryId(storyId: string) {
  const normalized = storyId.trim();
  if (!STORY_ID_PATTERN.test(normalized)) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset story id is invalid.",
    );
  }
  return normalized;
}

function validatePage(page: number) {
  if (!Number.isInteger(page) || page < 1 || page > 16) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset page is invalid.",
    );
  }
  return page;
}

function validateAttemptId(attemptId: string | undefined) {
  if (attemptId === undefined) return undefined;
  const normalized = attemptId.trim();
  if (!ATTEMPT_ID_PATTERN.test(normalized)) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset attempt id is invalid.",
    );
  }
  return normalized;
}

function normalizePrincipal(principal: TemporaryStoryAssetPrincipal) {
  if (
    !principal ||
    (principal.type !== "user" && principal.type !== "anonymous") ||
    typeof principal.id !== "string"
  ) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset principal is invalid.",
    );
  }
  const id = principal.id.trim();
  if (!id || id.length > 256 || /[\u0000-\u001f\u007f]/.test(id)) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset principal is invalid.",
    );
  }
  return { type: principal.type, id };
}

function hashPrincipal(principal: TemporaryStoryAssetPrincipal) {
  const normalized = normalizePrincipal(principal);
  return crypto
    .createHash("sha256")
    .update(`${normalized.type}:${normalized.id}`)
    .digest("hex");
}

function hashLease(lease: string) {
  return crypto.createHash("sha256").update(lease).digest("hex");
}

function safeHashEqual(left: string, right: string) {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

function normalizeNow(now?: number) {
  const value = now ?? Date.now();
  if (!Number.isFinite(value) || value < 0) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset timestamp is invalid.",
    );
  }
  return Math.floor(value);
}

function normalizeTtlSeconds(ttlSeconds?: number) {
  const configured = ttlSeconds ?? getTemporaryStoryAssetLimits().ttlSeconds;
  if (!Number.isFinite(configured) || configured <= 0) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset TTL is invalid.",
    );
  }
  return Math.min(Math.floor(configured), MAX_TTL_SECONDS);
}

function extensionForContentType(
  contentType: TemporaryStoryAssetContentType,
): TemporaryStoryAssetExtension {
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/png") return "png";
  return "webp";
}

function isPng(bytes: Buffer) {
  return (
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ) &&
    bytes.subarray(12, 16).toString("ascii") === "IHDR"
  );
}

function isJpeg(bytes: Buffer) {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  );
}

function isWebp(bytes: Buffer) {
  if (
    bytes.length < 16 ||
    bytes.subarray(0, 4).toString("ascii") !== "RIFF" ||
    bytes.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return false;
  }
  const chunkType = bytes.subarray(12, 16).toString("ascii");
  return (
    bytes.readUInt32LE(4) + 8 === bytes.length &&
    (chunkType === "VP8 " || chunkType === "VP8L" || chunkType === "VP8X")
  );
}

function detectContentType(bytes: Buffer): TemporaryStoryAssetContentType | null {
  if (isJpeg(bytes)) return "image/jpeg";
  if (isPng(bytes)) return "image/png";
  if (isWebp(bytes)) return "image/webp";
  return null;
}

function decodeStrictBase64(value: string) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 === 1) {
    return null;
  }
  const unpadded = value.replace(/=+$/, "");
  const padded = unpadded.padEnd(Math.ceil(unpadded.length / 4) * 4, "=");
  const bytes = Buffer.from(padded, "base64");
  return bytes.toString("base64").replace(/=+$/, "") === unpadded
    ? bytes
    : null;
}

/**
 * Performs strict base64, byte-size, MIME and container-signature validation.
 * It does not decode image pixels or enforce width/height limits.
 */
export function parseTemporaryStoryImageDataUri(source: string) {
  if (typeof source !== "string") {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_SOURCE",
      "Temporary story asset source is invalid.",
    );
  }
  const maxBytes = getTemporaryStoryAssetLimits().maxImageBytes;
  if (source.length > Math.ceil((maxBytes * 4) / 3) + 128) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_SOURCE",
      "Temporary story asset image is too large.",
    );
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
    source,
  );
  if (!match) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_SOURCE",
      "Temporary story asset must be a JPEG, PNG, or WebP base64 data URI.",
    );
  }

  const declaredContentType = match[1].toLowerCase() as TemporaryStoryAssetContentType;
  const bytes = decodeStrictBase64(match[2]);
  if (!bytes || bytes.length === 0 || bytes.length > maxBytes) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_SOURCE",
      "Temporary story asset image data is invalid or too large.",
    );
  }
  const detectedContentType = detectContentType(bytes);
  if (!detectedContentType || detectedContentType !== declaredContentType) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_SOURCE",
      "Temporary story asset image type does not match its content.",
    );
  }
  return { contentType: detectedContentType, bytes };
}

function isDemoSvgDataUri(source: string) {
  return (
    source.length <= 256 * 1024 &&
    /^data:image\/svg\+xml(?:;charset=[^,;]+)?,/i.test(source) &&
    source.includes(DEMO_SVG_MARKER)
  );
}

function isSafeStaticPath(source: string) {
  if (
    source.length === 0 ||
    source.length > 2048 ||
    !SAFE_STATIC_PATH_PATTERN.test(source) ||
    source.includes("\\") ||
    source.includes("?") ||
    source.includes("#")
  ) {
    return false;
  }
  try {
    return decodeURIComponent(source)
      .split("/")
      .filter(Boolean)
      .every((segment) => segment !== "." && segment !== "..");
  } catch {
    return false;
  }
}

export function classifyTemporaryStoryAssetSource(
  source: string,
):
  | { kind: "ingest" }
  | { kind: "passthrough"; reason: "demo-svg" | "static-path" } {
  if (isDemoSvgDataUri(source)) {
    return { kind: "passthrough", reason: "demo-svg" };
  }
  if (isSafeStaticPath(source)) {
    return { kind: "passthrough", reason: "static-path" };
  }
  return { kind: "ingest" };
}

export function getTemporaryStoryAssetUrl(assetId: string) {
  const normalized = validateAssetId(assetId);
  if (!normalized) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_INVALID_INPUT",
      "Temporary story asset id is invalid.",
    );
  }
  return `${TEMPORARY_STORY_ASSET_URL_PREFIX}${normalized}`;
}

function getMetadataPath(assetId: string) {
  return path.join(getTemporaryStoryAssetDirectory(), `${assetId}.json`);
}

function getAssetPath(assetId: string, extension: TemporaryStoryAssetExtension) {
  return path.join(getTemporaryStoryAssetDirectory(), `${assetId}.${extension}`);
}

async function ensureAssetDirectory() {
  const directory = getTemporaryStoryAssetDirectory();
  const missingDirectories: string[] = [];
  let currentPath = directory;
  while (true) {
    try {
      const stats = await fs.lstat(currentPath);
      if (!stats.isDirectory() || stats.isSymbolicLink()) {
        throw new TemporaryStoryAssetError(
          "TEMP_ASSET_STORAGE_UNAVAILABLE",
          "Temporary story asset path must contain only real directories.",
        );
      }
      break;
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException;
      if (nodeError.code !== "ENOENT") throw error;
      missingDirectories.push(currentPath);
      const parentPath = path.dirname(currentPath);
      if (parentPath === currentPath) throw error;
      currentPath = parentPath;
    }
  }
  for (const missingDirectory of missingDirectories.reverse()) {
    await fs.mkdir(missingDirectory, { mode: PRIVATE_DIRECTORY_MODE });
    const stats = await fs.lstat(missingDirectory);
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw new TemporaryStoryAssetError(
        "TEMP_ASSET_STORAGE_UNAVAILABLE",
        "Temporary story asset directory is invalid.",
      );
    }
  }
  const stats = await fs.lstat(directory);
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_STORAGE_UNAVAILABLE",
      "Temporary story asset directory is invalid.",
    );
  }
  await fs.chmod(directory, PRIVATE_DIRECTORY_MODE);
  return directory;
}

async function writeAtomically(filePath: string, data: Buffer | string) {
  const temporaryPath = `${filePath}.${process.pid}.${crypto
    .randomBytes(8)
    .toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporaryPath, data, {
      mode: PRIVATE_FILE_MODE,
      flag: "wx",
    });
    await fs.chmod(temporaryPath, PRIVATE_FILE_MODE);
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function isMetadata(value: unknown): value is TemporaryStoryAssetMetadata {
  if (!value || typeof value !== "object") return false;
  const metadata = value as Partial<TemporaryStoryAssetMetadata>;
  const expectedExtension = metadata.contentType
    ? extensionForContentType(metadata.contentType)
    : null;
  return (
    metadata.version === TEMPORARY_ASSET_VERSION &&
    Number.isInteger(metadata.revision) &&
    metadata.revision! >= 1 &&
    typeof metadata.assetId === "string" &&
    ASSET_ID_PATTERN.test(metadata.assetId) &&
    typeof metadata.storyId === "string" &&
    STORY_ID_PATTERN.test(metadata.storyId) &&
    Number.isInteger(metadata.page) &&
    metadata.page! >= 1 &&
    metadata.page! <= 16 &&
    (metadata.attemptId === undefined ||
      (typeof metadata.attemptId === "string" &&
        ATTEMPT_ID_PATTERN.test(metadata.attemptId))) &&
    typeof metadata.principalHash === "string" &&
    /^[a-f0-9]{64}$/.test(metadata.principalHash) &&
    typeof metadata.leaseHash === "string" &&
    /^[a-f0-9]{64}$/.test(metadata.leaseHash) &&
    Array.isArray(metadata.grantedPrincipalHashes) &&
    metadata.grantedPrincipalHashes.length <= MAX_GRANTED_PRINCIPALS &&
    metadata.grantedPrincipalHashes.every(
      (principalHash) =>
        typeof principalHash === "string" && /^[a-f0-9]{64}$/.test(principalHash),
    ) &&
    new Set(metadata.grantedPrincipalHashes).size ===
      metadata.grantedPrincipalHashes.length &&
    (metadata.state === "pending" || metadata.state === "committed") &&
    (metadata.contentType === "image/jpeg" ||
      metadata.contentType === "image/png" ||
      metadata.contentType === "image/webp") &&
    metadata.extension === expectedExtension &&
    Number.isInteger(metadata.byteSize) &&
    metadata.byteSize! > 0 &&
    metadata.byteSize! <= getTemporaryStoryAssetLimits().maxImageBytes &&
    typeof metadata.sha256 === "string" &&
    /^[a-f0-9]{64}$/.test(metadata.sha256) &&
    Number.isFinite(metadata.createdAt) &&
    Number.isFinite(metadata.updatedAt) &&
    Number.isFinite(metadata.expiresAt) &&
    metadata.createdAt! >= 0 &&
    metadata.updatedAt! >= metadata.createdAt! &&
    metadata.expiresAt! > metadata.createdAt!
  );
}

async function readMetadata(assetId: string) {
  try {
    const file = await fs.open(
      getMetadataPath(assetId),
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
    );
    let raw: string;
    try {
      const stats = await file.stat();
      if (!stats.isFile()) return null;
      raw = await file.readFile("utf8");
    } finally {
      await file.close();
    }
    const parsed = JSON.parse(raw) as unknown;
    return isMetadata(parsed) && parsed.assetId === assetId ? parsed : null;
  } catch {
    return null;
  }
}

async function readVerifiedAssetBytes(metadata: TemporaryStoryAssetMetadata) {
  try {
    const file = await fs.open(
      getAssetPath(metadata.assetId, metadata.extension),
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
    );
    let bytes: Buffer;
    try {
      const fileStats = await file.stat();
      if (!fileStats.isFile()) return null;
      bytes = await file.readFile();
    } finally {
      await file.close();
    }
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    return bytes.length === metadata.byteSize &&
      safeHashEqual(sha256, metadata.sha256) &&
      detectContentType(bytes) === metadata.contentType
      ? bytes
      : null;
  } catch {
    return null;
  }
}

/**
 * Callers hold the per-asset mutation lock, so read-check-write on the JSON
 * file is serialized; `expectedRevision` still guards against stale callers.
 */
async function writeMetadata(
  metadata: TemporaryStoryAssetMetadata,
  options: { expectedRevision?: number } = {},
) {
  if (options.expectedRevision !== undefined) {
    const current = await readMetadata(metadata.assetId);
    if (!current || current.revision !== options.expectedRevision) return false;
  }
  await writeAtomically(getMetadataPath(metadata.assetId), JSON.stringify(metadata));
  return true;
}

async function removeAssetFiles(
  assetId: string,
  extension?: TemporaryStoryAssetExtension,
) {
  const extensions: TemporaryStoryAssetExtension[] = extension
    ? [extension]
    : ["jpg", "png", "webp"];
  await Promise.all([
    fs.rm(getMetadataPath(assetId), { force: true }).catch(() => undefined),
    ...extensions.map((item) =>
      fs.rm(getAssetPath(assetId, item), { force: true }).catch(() => undefined),
    ),
  ]);
}

async function withAssetMutationLock<T>(
  assetId: string,
  operation: () => Promise<T>,
) {
  const previous = assetMutationQueues.get(assetId) || Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  assetMutationQueues.set(assetId, current);
  try {
    return await current;
  } finally {
    if (assetMutationQueues.get(assetId) === current) {
      assetMutationQueues.delete(assetId);
    }
  }
}

function metadataBelongsToPrincipal(
  metadata: TemporaryStoryAssetMetadata,
  principal: TemporaryStoryAssetPrincipal,
) {
  return safeHashEqual(metadata.principalHash, hashPrincipal(principal));
}

function metadataIsReadableByPrincipal(
  metadata: TemporaryStoryAssetMetadata,
  principal: TemporaryStoryAssetPrincipal,
) {
  const principalHash = hashPrincipal(principal);
  return (
    safeHashEqual(metadata.principalHash, principalHash) ||
    metadata.grantedPrincipalHashes.some((grantedHash) =>
      safeHashEqual(grantedHash, principalHash),
    )
  );
}

async function listMetadataAssetIds() {
  try {
    return (await fs.readdir(getTemporaryStoryAssetDirectory()))
      .map((fileName) => /^([A-Za-z0-9_-]{32})\.json$/.exec(fileName)?.[1])
      .filter((assetId): assetId is string => Boolean(assetId));
  } catch {
    return [];
  }
}

/** Reads live metadata, removing the asset when it has expired. */
async function readLiveMetadata(assetId: string, now: number) {
  const metadata = await readMetadata(assetId);
  if (!metadata) return null;
  if (metadata.expiresAt <= now) {
    await removeAssetFiles(assetId);
    return null;
  }
  return metadata;
}

function leaseMatches(metadata: TemporaryStoryAssetMetadata, lease: string) {
  return safeHashEqual(metadata.leaseHash, hashLease(lease));
}

export async function putTemporaryStoryAsset(
  input: {
    source: string;
    storyId: string;
    page: number;
    attemptId?: string;
    principal: TemporaryStoryAssetPrincipal;
    ttlSeconds?: number;
    now?: number;
  },
  // Kept for callers; the local backend is always durable.
  _options: { requireDurable?: boolean } = {},
): Promise<PutTemporaryStoryAssetResult> {
  void _options;
  const storyId = validateStoryId(input.storyId);
  const page = validatePage(input.page);
  const attemptId = validateAttemptId(input.attemptId);
  const principalHash = hashPrincipal(input.principal);
  const sourceClassification = classifyTemporaryStoryAssetSource(input.source);
  if (sourceClassification.kind === "passthrough") {
    return {
      kind: "passthrough",
      imageUrl: input.source,
      reason: sourceClassification.reason,
    };
  }

  const now = normalizeNow(input.now);
  const ttlSeconds = normalizeTtlSeconds(input.ttlSeconds);
  const { contentType, bytes } = parseTemporaryStoryImageDataUri(input.source);
  const assetId = crypto.randomBytes(24).toString("base64url");
  const lease = crypto.randomBytes(24).toString("base64url");
  const extension = extensionForContentType(contentType);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const metadata: TemporaryStoryAssetMetadata = {
    version: TEMPORARY_ASSET_VERSION,
    revision: 1,
    assetId,
    storyId,
    page,
    attemptId,
    principalHash,
    leaseHash: hashLease(lease),
    grantedPrincipalHashes: [],
    state: "pending",
    contentType,
    extension,
    byteSize: bytes.length,
    sha256,
    createdAt: now,
    updatedAt: now,
    expiresAt: now + ttlSeconds * 1000,
  };

  try {
    await sweepExpiredTemporaryStoryAssets(now).catch(() => undefined);
    await ensureAssetDirectory();
    // Bytes first, metadata second: a crash in between leaves an orphan image
    // that the sweep removes, never metadata pointing at missing bytes.
    await writeAtomically(getAssetPath(assetId, extension), bytes);
    await writeMetadata(metadata);
  } catch {
    await removeAssetFiles(assetId, extension);
    throw new TemporaryStoryAssetError(
      "TEMP_ASSET_STORAGE_UNAVAILABLE",
      "Temporary story asset could not be stored.",
    );
  }

  return {
    kind: "stored",
    assetId,
    lease,
    imageUrl: getTemporaryStoryAssetUrl(assetId),
    storyId,
    page,
    state: "pending",
    contentType,
    byteSize: bytes.length,
    sha256,
    createdAt: now,
    expiresAt: metadata.expiresAt,
  };
}

export async function readTemporaryStoryAsset(input: {
  assetId: string;
  principal: TemporaryStoryAssetPrincipal;
  now?: number;
}): Promise<ReadTemporaryStoryAssetResult | null> {
  const assetId = validateAssetId(input.assetId);
  if (!assetId) return null;
  const now = normalizeNow(input.now);

  return withAssetMutationLock(assetId, async () => {
    const metadata = await readLiveMetadata(assetId, now);
    if (!metadata) return null;
    // Pending bytes are an internal lease artifact; only committed assets are
    // served to the browser.
    if (metadata.state !== "committed") return null;
    if (!metadataIsReadableByPrincipal(metadata, input.principal)) return null;

    const bytes = await readVerifiedAssetBytes(metadata);
    if (!bytes) {
      await removeAssetFiles(assetId);
      return null;
    }
    return {
      assetId,
      storyId: metadata.storyId,
      page: metadata.page,
      attemptId: metadata.attemptId,
      state: metadata.state,
      contentType: metadata.contentType,
      byteSize: metadata.byteSize,
      sha256: metadata.sha256,
      etag: `"${metadata.sha256}"`,
      createdAt: metadata.createdAt,
      updatedAt: metadata.updatedAt,
      expiresAt: metadata.expiresAt,
      bytes,
    };
  });
}

export async function commitTemporaryStoryAsset(input: {
  assetId: string;
  lease: string;
  principal: TemporaryStoryAssetPrincipal;
  now?: number;
}) {
  const assetId = validateAssetId(input.assetId);
  if (!assetId || !ASSET_ID_PATTERN.test(input.lease)) return false;
  const now = normalizeNow(input.now);

  return withAssetMutationLock(assetId, async () => {
    const metadata = await readLiveMetadata(assetId, now);
    if (!metadata) return false;
    if (
      !metadataBelongsToPrincipal(metadata, input.principal) ||
      !leaseMatches(metadata, input.lease)
    ) {
      return false;
    }
    if (metadata.state === "committed") return true;
    if (!(await readVerifiedAssetBytes(metadata))) {
      await removeAssetFiles(assetId);
      return false;
    }

    try {
      return await writeMetadata(
        {
          ...metadata,
          revision: metadata.revision + 1,
          state: "committed",
          updatedAt: Math.max(now, metadata.updatedAt),
        },
        { expectedRevision: metadata.revision },
      );
    } catch {
      throw new TemporaryStoryAssetError(
        "TEMP_ASSET_STORAGE_UNAVAILABLE",
        "Temporary story asset could not be committed.",
      );
    }
  });
}

export async function grantTemporaryStoryAssetPrincipal(input: {
  assetId: string;
  lease: string;
  ownerPrincipal: TemporaryStoryAssetPrincipal;
  grantedPrincipal: TemporaryStoryAssetPrincipal;
  now?: number;
}) {
  const assetId = validateAssetId(input.assetId);
  if (!assetId || !ASSET_ID_PATTERN.test(input.lease)) return false;
  const now = normalizeNow(input.now);
  const grantedPrincipalHash = hashPrincipal(input.grantedPrincipal);

  return withAssetMutationLock(assetId, async () => {
    const metadata = await readLiveMetadata(assetId, now);
    if (!metadata) return false;
    if (
      metadata.state !== "pending" ||
      !metadataBelongsToPrincipal(metadata, input.ownerPrincipal) ||
      !leaseMatches(metadata, input.lease)
    ) {
      return false;
    }
    if (safeHashEqual(metadata.principalHash, grantedPrincipalHash)) return true;
    if (
      metadata.grantedPrincipalHashes.some((principalHash) =>
        safeHashEqual(principalHash, grantedPrincipalHash),
      )
    ) {
      return true;
    }
    if (metadata.grantedPrincipalHashes.length >= MAX_GRANTED_PRINCIPALS) {
      throw new TemporaryStoryAssetError(
        "TEMP_ASSET_INVALID_INPUT",
        "Temporary story asset has reached its principal grant limit.",
      );
    }
    try {
      return await writeMetadata(
        {
          ...metadata,
          revision: metadata.revision + 1,
          grantedPrincipalHashes: [
            ...metadata.grantedPrincipalHashes,
            grantedPrincipalHash,
          ],
          updatedAt: Math.max(now, metadata.updatedAt),
        },
        { expectedRevision: metadata.revision },
      );
    } catch {
      throw new TemporaryStoryAssetError(
        "TEMP_ASSET_STORAGE_UNAVAILABLE",
        "Temporary story asset principal grant could not be stored.",
      );
    }
  });
}

export async function discardTemporaryStoryAsset(input: {
  assetId: string;
  lease: string;
  principal: TemporaryStoryAssetPrincipal;
}) {
  const assetId = validateAssetId(input.assetId);
  if (!assetId || !ASSET_ID_PATTERN.test(input.lease)) return false;

  return withAssetMutationLock(assetId, async () => {
    const metadata = await readMetadata(assetId);
    if (
      !metadata ||
      metadata.state !== "pending" ||
      !metadataBelongsToPrincipal(metadata, input.principal) ||
      !leaseMatches(metadata, input.lease)
    ) {
      return false;
    }
    await removeAssetFiles(assetId);
    return true;
  });
}

export async function deleteTemporaryStoryAsset(input: {
  assetId: string;
  principal: TemporaryStoryAssetPrincipal;
}) {
  const assetId = validateAssetId(input.assetId);
  if (!assetId) return false;
  return withAssetMutationLock(assetId, async () => {
    const metadata = await readMetadata(assetId);
    if (!metadata || !metadataBelongsToPrincipal(metadata, input.principal)) {
      return false;
    }
    await removeAssetFiles(assetId);
    return true;
  });
}

export async function touchTemporaryStoryAssets(input: {
  storyId: string;
  principal: TemporaryStoryAssetPrincipal;
  ttlSeconds?: number;
  now?: number;
}) {
  const storyId = validateStoryId(input.storyId);
  normalizePrincipal(input.principal);
  const now = normalizeNow(input.now);
  const nextExpiresAt = now + normalizeTtlSeconds(input.ttlSeconds) * 1000;
  let touched = 0;

  for (const assetId of await listMetadataAssetIds()) {
    await withAssetMutationLock(assetId, async () => {
      const metadata = await readLiveMetadata(assetId, now);
      if (
        !metadata ||
        metadata.storyId !== storyId ||
        metadata.state !== "committed" ||
        !metadataBelongsToPrincipal(metadata, input.principal) ||
        nextExpiresAt <= metadata.expiresAt
      ) {
        return;
      }
      try {
        const stored = await writeMetadata(
          {
            ...metadata,
            revision: metadata.revision + 1,
            updatedAt: now,
            expiresAt: nextExpiresAt,
          },
          { expectedRevision: metadata.revision },
        );
        if (stored) touched += 1;
      } catch {
        throw new TemporaryStoryAssetError(
          "TEMP_ASSET_STORAGE_UNAVAILABLE",
          "Temporary story assets could not be extended.",
        );
      }
    });
  }
  return touched;
}

export async function deleteTemporaryStoryAssets(input: {
  storyId: string;
  principal: TemporaryStoryAssetPrincipal;
}) {
  const storyId = validateStoryId(input.storyId);
  normalizePrincipal(input.principal);
  let deleted = 0;

  for (const assetId of await listMetadataAssetIds()) {
    await withAssetMutationLock(assetId, async () => {
      const metadata = await readMetadata(assetId);
      if (
        !metadata ||
        metadata.storyId !== storyId ||
        !metadataBelongsToPrincipal(metadata, input.principal)
      ) {
        return;
      }
      await removeAssetFiles(assetId);
      deleted += 1;
    });
  }
  return deleted;
}

async function removeIfOlderThan(filePath: string, threshold: number) {
  try {
    const stats = await fs.lstat(filePath);
    if (!stats.isSymbolicLink() && stats.mtimeMs > threshold) return false;
    await fs.rm(filePath, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function sweepExpiredTemporaryStoryAssets(
  now = Date.now(),
): Promise<TemporaryStoryAssetSweepResult> {
  const normalizedNow = normalizeNow(now);
  const directory = getTemporaryStoryAssetDirectory();
  let fileNames: string[];
  try {
    fileNames = await fs.readdir(directory);
  } catch {
    return {
      deletedExpiredAssets: 0,
      deletedOrphans: 0,
      deletedTemporaryFiles: 0,
      cleanupFailures: 0,
    };
  }

  let deletedExpiredAssets = 0;
  let deletedOrphans = 0;
  let deletedTemporaryFiles = 0;
  const activeAssets = new Set<string>();
  const metadataAssetIds = fileNames
    .map((fileName) => /^([A-Za-z0-9_-]{32})\.json$/.exec(fileName)?.[1])
    .filter((assetId): assetId is string => Boolean(assetId));

  for (const assetId of metadataAssetIds) {
    await withAssetMutationLock(assetId, async () => {
      const metadata = await readMetadata(assetId);
      if (!metadata) {
        await removeAssetFiles(assetId);
        deletedOrphans += 1;
        return;
      }
      if (metadata.expiresAt <= normalizedNow) {
        await removeAssetFiles(assetId);
        deletedExpiredAssets += 1;
        return;
      }
      activeAssets.add(assetId);
    });
  }

  // Image files without metadata are orphans from an interrupted put; the
  // grace window avoids racing a put that is between its two writes.
  const orphanThreshold = normalizedNow - ORPHAN_GRACE_MS;
  for (const fileName of fileNames) {
    const filePath = path.join(directory, fileName);
    if (fileName.endsWith(".tmp")) {
      if (await removeIfOlderThan(filePath, orphanThreshold)) {
        deletedTemporaryFiles += 1;
      }
      continue;
    }
    const assetMatch = /^([A-Za-z0-9_-]{32})\.(?:jpg|png|webp)$/.exec(fileName);
    if (
      assetMatch &&
      !activeAssets.has(assetMatch[1]) &&
      (await removeIfOlderThan(filePath, orphanThreshold))
    ) {
      deletedOrphans += 1;
    }
  }

  return {
    deletedExpiredAssets,
    deletedOrphans,
    deletedTemporaryFiles,
    cleanupFailures: 0,
  };
}