/**
 * Local-first storage for the creation workspace. Story text and drafts stay on
 * this device until the family publishes a book, mirroring the existing
 * "unfinished work never leaves the browser" rule.
 */

const DB_NAME = "storybloom-workspace";
const DB_VERSION = 1;
const LOCAL_STORAGE_PREFIX = "storybloom.workspace.v1.";

export const WORKSPACE_STORE_STORY_TEXTS = "story-texts";
export const WORKSPACE_STORE_DRAFTS = "drafts";

export type WorkspaceStore =
  | typeof WORKSPACE_STORE_STORY_TEXTS
  | typeof WORKSPACE_STORE_DRAFTS;

const WORKSPACE_STORES: WorkspaceStore[] = [
  WORKSPACE_STORE_STORY_TEXTS,
  WORKSPACE_STORE_DRAFTS,
];

function canUseBrowserStorage() {
  return typeof window !== "undefined";
}

export function createWorkspaceId(prefix: string) {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replaceAll("-", "")
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

function fallbackKey(store: WorkspaceStore) {
  return `${LOCAL_STORAGE_PREFIX}${store}`;
}

export function openWorkspaceDb() {
  if (!canUseBrowserStorage() || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }

  return new Promise<IDBDatabase | null>((resolve) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      WORKSPACE_STORES.forEach((store) => {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: "id" });
        }
      });
    };

    request.onerror = () => resolve(null);
    request.onsuccess = () => resolve(request.result);
  });
}

function readFallbackRecords<T>(store: WorkspaceStore) {
  if (!canUseBrowserStorage()) {
    return [] as T[];
  }

  try {
    const raw = window.localStorage.getItem(fallbackKey(store));
    if (!raw) return [] as T[];
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : ([] as T[]);
  } catch {
    return [] as T[];
  }
}

function writeFallbackRecords<T>(store: WorkspaceStore, records: T[]) {
  if (!canUseBrowserStorage()) {
    return false;
  }

  try {
    window.localStorage.setItem(fallbackKey(store), JSON.stringify(records));
    return true;
  } catch {
    // Storage can be full or disabled; callers keep working in memory.
    return false;
  }
}

function readIndexedDbRecords<T>(db: IDBDatabase, store: WorkspaceStore) {
  return new Promise<T[]>((resolve) => {
    try {
      const transaction = db.transaction(store, "readonly");
      const request = transaction.objectStore(store).getAll();

      request.onerror = () => resolve([]);
      request.onsuccess = () => {
        resolve(Array.isArray(request.result) ? (request.result as T[]) : []);
      };
    } catch {
      resolve([]);
    }
  });
}

function writeIndexedDbRecord<T>(db: IDBDatabase, store: WorkspaceStore, record: T) {
  return new Promise<boolean>((resolve) => {
    try {
      const transaction = db.transaction(store, "readwrite");
      transaction.objectStore(store).put(record);
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function deleteIndexedDbRecord(db: IDBDatabase, store: WorkspaceStore, id: string) {
  return new Promise<boolean>((resolve) => {
    try {
      const transaction = db.transaction(store, "readwrite");
      transaction.objectStore(store).delete(id);
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function mergeById<T extends { id: string }>(indexedDbRecords: T[], fallbackRecords: T[]) {
  const byId = new Map<string, T>();
  fallbackRecords.forEach((record) => byId.set(record.id, record));
  indexedDbRecords.forEach((record) => byId.set(record.id, record));
  return Array.from(byId.values());
}

export async function readWorkspaceRecords<T extends { id: string }>(
  store: WorkspaceStore,
) {
  const fallbackRecords = readFallbackRecords<T>(store);
  const db = await openWorkspaceDb();
  if (!db) return fallbackRecords;

  const records = await readIndexedDbRecords<T>(db, store);
  db.close();
  return mergeById(records, fallbackRecords);
}

export async function writeWorkspaceRecord<T extends { id: string }>(
  store: WorkspaceStore,
  record: T,
) {
  const db = await openWorkspaceDb();
  if (db) {
    const didWrite = await writeIndexedDbRecord(db, store, record);
    db.close();
    if (didWrite) {
      // IndexedDB is authoritative; drop the same record from the local
      // fallback so a future read cannot resurrect an outdated copy.
      writeFallbackRecords(
        store,
        readFallbackRecords<T>(store).filter((item) => item.id !== record.id),
      );
      return true;
    }
  }

  const fallbackRecords = readFallbackRecords<T>(store).filter(
    (item) => item.id !== record.id,
  );
  return writeFallbackRecords(store, [record, ...fallbackRecords]);
}

export async function deleteWorkspaceRecord(store: WorkspaceStore, id: string) {
  const db = await openWorkspaceDb();
  const didDelete = db ? await deleteIndexedDbRecord(db, store, id) : false;
  db?.close();

  const fallbackRecords = readFallbackRecords<{ id: string }>(store).filter(
    (item) => item.id !== id,
  );
  writeFallbackRecords(store, fallbackRecords);
  return didDelete;
}
