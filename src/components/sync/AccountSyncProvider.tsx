"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { localGrowthRepository } from "@/lib/repositories/local-growth-repository";
import type { AccountSnapshot } from "@/lib/sync/account-cache";
import type { SavedStory } from "@/lib/repositories/story-repository";

/**
 * Account data for signed-in pages.
 *
 * Books come from the server shelf (`/api/stories`, SQLite) so they are the
 * same on every device. There is no browser-side copy to reconcile, so the
 * former local-first sync engine is gone; `mutate` runs the operation and
 * reloads. Growth records are still read from this browser until they move to
 * the server.
 */
const empty: AccountSnapshot = { stories: [], growth: [] };
type CloudCounts = { stories: number; growth: number };
type SyncContext = AccountSnapshot & {
  loading: boolean; message: string; needsPhotoConsent: boolean; photoRecords: number; cloudCounts?: CloudCounts;
  refresh: () => Promise<void>; allowPhotos: () => void;
  mutate: (operation: () => Promise<void>) => Promise<void>;
};
const Context = createContext<SyncContext | null>(null);

export function useAccountSync() {
  const context = useContext(Context);
  if (!context) throw new Error("account-sync-provider-missing");
  return context;
}

type ServerStory = SavedStory & { assetManifest?: SavedStory["assetManifest"] };

async function fetchServerStories(): Promise<SavedStory[]> {
  const response = await fetch("/api/stories", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("server-stories-unavailable");
  const body = (await response.json()) as { stories?: ServerStory[] };
  return (body.stories || []).map((story) => ({
    ...story,
    assetManifest: story.assetManifest || { version: 1, pages: [] },
  }));
}

export default function AccountSyncProvider({ children }: { children: ReactNode }) {
  const { session, loading: authLoading } = useAuth();
  const userId = session?.user.id;
  const ownerRef = useRef(userId);
  ownerRef.current = userId;
  const [data, setData] = useState<AccountSnapshot & { owner?: string }>({ ...empty });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    const owner = userId;
    if (!owner) return;
    setLoading(true);
    try {
      const [stories, growth] = await Promise.all([
        fetchServerStories(),
        localGrowthRepository.list().catch(() => []),
      ]);
      if (ownerRef.current !== owner) return;
      setData({ owner, stories, growth });
      setMessage("账号书架已更新");
    } catch {
      if (ownerRef.current === owner) setMessage("书架暂时无法读取，请检查网络后重试。");
    } finally {
      if (ownerRef.current === owner) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId || authLoading) return;
    void refresh();
    const onFocus = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("storybloom:account-data-dirty", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storybloom:account-data-dirty", onFocus);
    };
  }, [authLoading, refresh, userId]);

  const mutate = useCallback(async (operation: () => Promise<void>) => {
    try { await operation(); } finally { await refresh(); }
  }, [refresh]);

  const visible = userId && data.owner === userId ? data : empty;
  const value = useMemo<SyncContext>(() => ({
    ...visible,
    loading: authLoading || (!!userId && (data.owner !== userId || loading)),
    message: userId ? message || "正在读取账号书架…" : "登录后，绘本保存在你的账号里，任何设备都能看到。",
    needsPhotoConsent: false,
    photoRecords: 0,
    cloudCounts: userId ? { stories: visible.stories.length, growth: visible.growth.length } : undefined,
    refresh,
    allowPhotos: () => {},
    mutate,
  }), [authLoading, data.owner, loading, message, mutate, refresh, userId, visible]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}