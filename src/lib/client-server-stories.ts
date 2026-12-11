import type { StoryHistoryStatus } from "@/lib/client-history";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { GenerateResponse } from "@/types";

export type ServerStory = {
  id: string;
  storyId: string;
  clientStoryId: string;
  result: GenerateResponse;
  status: StoryHistoryStatus;
  imageProgress: { complete: number; total: number };
  createdAt: string;
  updatedAt: string;
};

async function currentAccessToken() {
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    return data.session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Saves a generated book to the signed-in user's server shelf.
 * Returns null when nobody is signed in; throws when the server rejects it.
 */
export async function saveStoryToServer(
  result: GenerateResponse,
  fetcher: typeof fetch = fetch,
): Promise<ServerStory | null> {
  const token = await currentAccessToken();
  if (!token) return null;
  const response = await fetcher("/api/stories", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    credentials: "same-origin",
    body: JSON.stringify({ result }),
  });
  if (response.status === 401) return null;
  const body = (await response.json().catch(() => null)) as
    | { story?: ServerStory; error?: string }
    | null;
  if (!response.ok || !body?.story) {
    throw new Error(body?.error || `server-story-save-failed:${response.status}`);
  }
  return body.story;
}