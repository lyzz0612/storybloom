import "server-only";

import { NextRequest, NextResponse } from "next/server";
import {
  createUserStoryAssetPrincipal,
  resolveStoryAssetRequestPrincipal,
} from "@/lib/story-asset-principal";
import { StoryStoreError, type TemporaryAssetReader } from "@/lib/stories/story-store";
import { AuthenticationError } from "@/lib/supabase/server-auth";
import { readTemporaryStoryAsset } from "@/lib/temporary-story-asset-store";

export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

/**
 * Reads temporary generation assets as the same principals the browser uses to
 * view them: the device's anonymous asset session and the signed-in user.
 */
export function createTemporaryAssetReader(
  request: NextRequest,
  userId: string,
): TemporaryAssetReader {
  let principals: Promise<Array<{ type: "user" | "anonymous"; id: string }>> | null =
    null;
  const resolvePrincipals = () => {
    principals ||= resolveStoryAssetRequestPrincipal(request)
      .then((resolved) => [
        resolved.anonymousPrincipal,
        createUserStoryAssetPrincipal(userId),
      ])
      .catch(() => []);
    return principals;
  };
  return async (assetId) => {
    for (const principal of await resolvePrincipals()) {
      const asset = await readTemporaryStoryAsset({ assetId, principal });
      if (asset) return { bytes: asset.bytes, contentType: asset.contentType };
    }
    return null;
  };
}

export function storyErrorResponse(error: unknown) {
  if (error instanceof AuthenticationError) {
    return NextResponse.json(
      { error: error.message },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }
  if (error instanceof StoryStoreError) {
    const status = error.code === "STORY_NOT_FOUND" ? 404 : 400;
    return NextResponse.json(
      { error: error.message },
      { status, headers: NO_STORE_HEADERS },
    );
  }
  console.error("[stories] request failed", error);
  return NextResponse.json(
    { error: "绘本暂时无法保存或读取，请稍后再试。" },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}