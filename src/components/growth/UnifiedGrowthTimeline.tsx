"use client";
import { useAuth } from "@/hooks/useAuth";
import { useAccountSync } from "@/components/sync/AccountSyncProvider";
import AccountSyncStatus from "@/components/sync/AccountSyncStatus";
import { localGrowthRepository } from "@/lib/repositories/local-growth-repository";
import { openAccountStory } from "@/lib/sync/open-account-story";
import GrowthTimeline from "./GrowthTimeline";

/**
 * Growth timeline for signed-in users. Growth records are kept in this
 * browser (with their photos); books linked to them are opened from the
 * server shelf when a copy exists there.
 */
export default function UnifiedGrowthTimeline({ childKey }: { childKey: string }) {
  const { session } = useAuth();
  const sync = useAccountSync();
  return <><AccountSyncStatus /><GrowthTimeline childKey={childKey} repository={localGrowthRepository} source="account" embedded basePath="/user/growth" onOpenStory={async record => {
    if (!session) return;
    const story = sync.stories.find(row => row.clientStoryId === record.storyId);
    await openAccountStory(story?.result || record.story, session.user.id, story?.id);
  }} /></>;
}