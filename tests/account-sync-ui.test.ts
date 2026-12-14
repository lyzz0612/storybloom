import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Timeline from "@/features/inspirations/Timeline";
import Collection from "@/features/me/Collection";
import { books, drafts, inspirations, stories } from "@/lib/client-content";
import InspirationsPage from "@/app/(app)/inspirations/page";
import MyInspirationsPage from "@/app/(app)/me/inspirations/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("next/link", () => ({ default: "a" }));

afterEach(() => vi.unstubAllGlobals());

describe("server-backed account screens", () => {
  it("uses one timeline in both places and offers creation only on the inspiration tab", () => {
    expect(InspirationsPage().type).toBe(Timeline);
    expect(MyInspirationsPage().type).toBe(Timeline);
    const timeline = renderToStaticMarkup(createElement(InspirationsPage));
    const personal = renderToStaticMarkup(createElement(MyInspirationsPage));
    expect(timeline).toContain("记录一条灵感");
    expect(personal).not.toContain("记录一条灵感");
    expect(personal).toContain("我的灵感");
    for (const html of [timeline, personal]) {
      expect(html).toContain("正在读取灵感");
      expect(html).not.toContain("还没有灵感");
    }
  });

  it.each([["books", "绘本"], ["stories", "故事"], ["drafts", "草稿"]] as const)(
    "renders the independent %s collection without showing a false empty state",
    (kind, label) => {
      const html = renderToStaticMarkup(createElement(Collection, { kind }));
      expect(html).toContain(`我的${label}`);
      expect(html).toContain(`正在读取${label}`);
      expect(html).not.toContain(`还没有${label}`);
    },
  );

  it("reads each list from the signed-in server without a browser-side copy", async () => {
    const request = vi.fn(async () => Response.json({ books: [{ id: "book" }], drafts: [], stories: [], inspirations: [] }));
    vi.stubGlobal("fetch", request);
    expect(await books.list()).toEqual([{ id: "book" }]);
    await drafts.summaries();
    await stories.list();
    await inspirations.list();
    expect(request).toHaveBeenCalledTimes(4);
    for (const path of ["books", "drafts?summary=1", "story-texts", "inspirations"]) {
      expect(request).toHaveBeenCalledWith(`/api/${path}`, expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
    }
    request.mockResolvedValueOnce(Response.json({ error: "请重新登录" }, { status: 401 }));
    await expect(books.list()).rejects.toMatchObject({ status: 401, message: "请重新登录" });
  });
});
