"use client";

export type AdminUser = {
  id: string;
  username: string;
  displayName: string | null;
  disabled: boolean;
  dailyLimit: number | null;
  createdAt: string;
  storyCount: number;
};

export async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error || `请求失败（${response.status}）`);
  return body as T;
}

export function formatDate(value: string) {
  try {
    return new Date(value).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return value;
  }
}

export function formatDay(value: string) {
  try {
    return new Date(value).toLocaleDateString("zh-CN");
  } catch {
    return value;
  }
}
