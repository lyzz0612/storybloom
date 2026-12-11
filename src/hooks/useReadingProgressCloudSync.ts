"use client";

import { useCallback } from "react";
import type { ReadingProgressRecord } from "@/lib/reading-progress";

/**
 * Reading position is kept in this browser. The hosted version optionally
 * mirrored it to Supabase; that store is gone, so this is a no-op callback
 * kept for the reader's call site.
 */
export function useReadingProgressCloudSync() {
  return useCallback((_record: ReadingProgressRecord, _status?: string) => {
    void _record;
    void _status;
  }, []);
}