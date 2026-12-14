import type { GenerateResponse } from "@/types";

/** Shape of the original server-side stories API. No browser history store. */
export type StoryHistoryStatus = "generating" | "complete" | "failed";

export interface StoryHistoryRecord {
  storyId: string;
  result: GenerateResponse;
  createdAt: string;
  updatedAt: string;
  status: StoryHistoryStatus;
  imageProgress: {
    complete: number;
    total: number;
  };
}
