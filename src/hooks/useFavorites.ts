"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createFavoriteKey,
  FAVORITES_CHANGED_EVENT,
  isFavorite,
  listFavoriteRecords,
  setFavorite,
  type FavoriteRecord,
} from "@/lib/favorites";
import type { StoryContentType } from "@/lib/reading-progress";

export function useFavorites() {
  const [records, setRecords] = useState<FavoriteRecord[]>([]);

  useEffect(() => {
    const refresh = () => setRecords(listFavoriteRecords());
    refresh();
    window.addEventListener(FAVORITES_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(FAVORITES_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const keys = useMemo(
    () =>
      new Set(
        records.map((record) =>
          createFavoriteKey(record.contentType, record.contentId),
        ),
      ),
    [records],
  );

  const toggle = useCallback(
    (contentType: StoryContentType, contentId: string) => {
      const record = setFavorite(
        contentType,
        contentId,
        !isFavorite(contentType, contentId),
      );

      return !record.deletedAt;
    },
    [],
  );

  return { records, keys, toggle };
}
