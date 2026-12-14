import { stories } from "@/lib/client-content";
export * from "@/lib/stories/story-text-model";

export const listStoryTexts = stories.list;
export const getStoryText = stories.get;
export const createStoryText = stories.create;
export const saveStoryText = stories.update;
export const deleteStoryText = stories.remove;
