/**
 * Browser-side family character access over `/api/family/characters`.
 *
 * Function names and arguments match the hosted (Supabase) version so the
 * family UI did not need restructuring; the first `client` argument is unused
 * and kept only for call-site compatibility. Auth is the `sb_session` cookie.
 */
type UnusedClient = unknown;

export type FamilyCharacterGroup = {
  id: string;
  user_id: string;
  name: string;
  sort: number;
  character_count: number;
  created_at: string;
  updated_at: string;
};

type FamilyListResponse = {
  profileId: string;
  characters: unknown[];
  groups: FamilyCharacterGroup[];
  voices: unknown[];
  urls: Record<string, string>;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...init });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error || "形象资料请求失败，请稍后再试。");
  return body as T;
}

let cache: Promise<FamilyListResponse> | null = null;

/** One request serves the list, voices and photo URLs; cleared after writes. */
export function loadFamilyData(force = false) {
  if (force || !cache) {
    cache = request<FamilyListResponse>("/api/family/characters").catch((error) => {
      cache = null;
      throw error;
    });
  }
  return cache;
}

function invalidate() {
  cache = null;
}

export async function ensureFamilyProfile(
  _client: UnusedClient,
  _userId: string,
  _options: { displayName?: string; locale?: string } = {},
) {
  void _client;
  void _userId;
  void _options;
  return (await loadFamilyData()).profileId;
}

export async function listFamilyCharacters<T>(
  _client: UnusedClient,
  _filter: { userId?: string; profileId?: string },
) {
  void _client;
  void _filter;
  return (await loadFamilyData(true)).characters as T[];
}

export async function countFamilyCharacters(_client: UnusedClient, _userId: string) {
  void _client;
  void _userId;
  return (await loadFamilyData()).characters.length;
}

export async function upsertFamilyCharacter(
  _client: UnusedClient,
  payload: Record<string, unknown>,
) {
  void _client;
  await request("/api/family/characters", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  invalidate();
}

export async function updateFamilyCharacter(
  _client: UnusedClient,
  _userId: string,
  id: string,
  patch: Record<string, unknown>,
) {
  void _client;
  void _userId;
  await request(`/api/family/characters/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  invalidate();
}

export async function deleteFamilyCharacter(
  _client: UnusedClient,
  _userId: string,
  id: string,
) {
  void _client;
  void _userId;
  await request(`/api/family/characters/${encodeURIComponent(id)}`, { method: "DELETE" });
  invalidate();
}

/**
 * Deletes several presets at once. Passing `groupId` (null = ungrouped) lets the
 * server remove everything in that group; `ids` covers explicit selections.
 */
export async function deleteFamilyCharacters(
  _client: UnusedClient,
  target: { ids?: string[]; groupId?: string | null },
) {
  void _client;
  const body = await request<{ deleted: number }>("/api/family/characters", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target),
  });
  invalidate();
  return body.deleted;
}

export async function createFamilyCharacterGroup(name: string) {
  const body = await request<{ group: FamilyCharacterGroup }>("/api/family/character-groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  invalidate();
  return body.group;
}

export async function renameFamilyCharacterGroup(id: string, name: string) {
  const body = await request<{ group: FamilyCharacterGroup }>(
    `/api/family/character-groups/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
  );
  invalidate();
  return body.group;
}

export async function deleteFamilyCharacterGroup(id: string) {
  await request(`/api/family/character-groups/${encodeURIComponent(id)}`, { method: "DELETE" });
  invalidate();
}

/**
 * `path` is `<userId>/<characterId>/source.<ext>`; the server picks the final
 * extension from the blob type and returns the stored path.
 */
export async function uploadFamilyPhoto(
  _client: UnusedClient,
  path: string,
  blob: Blob,
) {
  void _client;
  const characterId = path.split("/")[1];
  if (!characterId) throw new Error("照片路径无效。");
  const contentType =
    blob.type && ["image/webp", "image/jpeg", "image/png"].includes(blob.type)
      ? blob.type
      : "image/webp";
  const body = await request<{ path: string }>(
    `/api/family/characters/${encodeURIComponent(characterId)}?name=source`,
    { method: "POST", headers: { "Content-Type": contentType }, body: blob },
  );
  invalidate();
  return body.path;
}

/** Old photo files are replaced or removed by the server; nothing to do here. */
export async function removeFamilyPhotos(_client: UnusedClient, _paths: string[]) {
  void _client;
  void _paths;
}

export async function createFamilyPhotoUrls(_client: UnusedClient, paths: string[]) {
  void _client;
  const urls = (await loadFamilyData()).urls;
  return Object.fromEntries(paths.filter((path) => urls[path]).map((path) => [path, urls[path]]));
}