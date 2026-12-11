import { imageUrlToDataUrl } from "@/lib/client-images";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import { isActiveRecordOwner } from "./account-ownership";
import type { GenerateResponse } from "@/types";

/**
 * Opens a server-shelf book in the reader. The reader loads books from this
 * browser's history store, so the book (with its images inlined) is copied
 * there first. The server copy stays the source of truth.
 */
export async function openAccountStory(story: GenerateResponse, userId: string, _cloudId?: string) {
  void _cloudId;
  if (!isActiveRecordOwner(userId)) throw new Error("账号已切换，请重新选择绘本");
  const pages = await Promise.all(story.pages.map(async page => {
    if (!page.imageUrl || page.imageUrl.startsWith("data:")) return page;
    const dataUrl = await imageUrlToDataUrl(page.imageUrl);
    if (!dataUrl) throw new Error("图片加载失败，请联网后重试");
    return { ...page, imageUrl: dataUrl };
  }));
  if (!isActiveRecordOwner(userId)) throw new Error("账号已切换，请重新选择绘本");
  await localStoryRepository.save({ result: { ...story, pages } });
  if (isActiveRecordOwner(userId)) window.location.href = `/?mode=minimal&book=${encodeURIComponent(story.storyId)}`;
}