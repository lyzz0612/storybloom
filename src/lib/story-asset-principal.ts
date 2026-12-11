import "server-only";

import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import type { TemporaryStoryAssetPrincipal } from "@/lib/temporary-story-asset-store";
import { AuthenticationError, getAuthenticatedUser } from "@/lib/auth/session";

/**
 * Generation and temporary-asset ownership.
 *
 * Generating requires a signed-in user, so the owner of every task, story and
 * temporary asset is simply that user. The principal id is a stable opaque
 * hash of the user id (no secret needed: it never leaves the server as a
 * capability, and possession of it grants nothing without the session cookie).
 *
 * The anonymous browser cookie and the HMAC signing secret from the hosted
 * version are gone; the exported names are kept so call sites stay unchanged.
 */
const PRINCIPAL_VERSION = "v1";
const PRINCIPAL_ID_PATTERN = /^v1_[a-f0-9]{64}$/;

export type StoryAssetRequestPrincipal = {
  principal: TemporaryStoryAssetPrincipal;
  /** Same as `principal`; kept for callers written against the hosted version. */
  anonymousPrincipal: TemporaryStoryAssetPrincipal;
  userPrincipal: TemporaryStoryAssetPrincipal;
  createdAnonymousSession: false;
  anonymousSessionToken: "";
};

/** Thrown when an ownership check is attempted without a signed-in user. */
export class StoryAssetPrincipalConfigurationError extends AuthenticationError {}

export function isStoryAssetPrincipalConfigured() {
  return true;
}

export function createUserStoryAssetPrincipal(userId: string) {
  const normalized = userId.trim();
  if (!normalized || normalized.length > 256) {
    throw new Error("Invalid user story asset principal.");
  }
  return {
    type: "user" as const,
    id: `${PRINCIPAL_VERSION}_${crypto
      .createHash("sha256")
      .update(`${PRINCIPAL_VERSION}:user:${normalized}`)
      .digest("hex")}`,
  } satisfies TemporaryStoryAssetPrincipal;
}

export async function resolveStoryAssetRequestPrincipal(
  request: NextRequest | Request,
): Promise<StoryAssetRequestPrincipal> {
  const user = await getAuthenticatedUser(request);
  if (!user) throw new StoryAssetPrincipalConfigurationError();
  const principal = createUserStoryAssetPrincipal(user.id);
  return {
    principal,
    anonymousPrincipal: principal,
    userPrincipal: principal,
    createdAnonymousSession: false,
    anonymousSessionToken: "",
  };
}

/** No anonymous cookie exists any more; the response is returned unchanged. */
export function attachStoryAssetSessionCookie(
  response: NextResponse,
  _resolved?: unknown,
) {
  void _resolved;
  return response;
}

export function isOpaqueStoryAssetPrincipalId(value: string) {
  return PRINCIPAL_ID_PATTERN.test(value);
}