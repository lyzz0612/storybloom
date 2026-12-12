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
 * same on every device; growth records are still read from this browser.
 * Refreshing simply reads both again, so the bookshelf never asks the visitor
 * to "sync": there is no local copy to reconcile.
 */
const empty: AccountSnapshot = { stories: [], growth: [] };
type SyncContext = AccountSnapshot & {
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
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
  const [loadedOwner, setLoadedOwner] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const owner = userId;
    if (!owner) return;
    setLoading(true);
    try {
      const [storiesResult, growthResult] = await Promise.allSettled([
        fetchServerStories(),
        localGrowthRepository.list(),
      ]);
      if (ownerRef.current !== owner) return;
      setData((previous) => ({
        owner,
        stories:
          storiesResult.status === "fulfilled"
            ? storiesResult.value
            : previous.owner === owner
              ? previous.stories
              : [],
        growth:
          growthResult.status === "fulfilled"
            ? growthResult.value
            : previous.owner === owner
              ? previous.growth
              : [],
      }));
      setError(
        storiesResult.status === "rejected"
          ? "没能读取账号里的绘本，请检查网络后重试。"
          : null,
      );
      setLoadedOwner(owner);
    } finally {
      if (ownerRef.current === owner) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setData({ ...empty });
      setLoadedOwner(null);
      setError(null);
      setLoading(false);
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
    loading: authLoading || (!!userId && (loadedOwner !== userId || loading)),
    error: userId && loadedOwner === userId ? error : null,
    refresh,
    mutate,
  }), [authLoading, error, loadedOwner, loading, mutate, refresh, userId, visible]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
