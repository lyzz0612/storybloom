import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Landing from "@/components/home/Landing";
import type { PublicBookPreview } from "@/lib/books/book-model";

vi.mock("next/image", () => ({
  default: (props: { src?: string; alt?: string }) => createElement("img", { src: props.src, alt: props.alt }),
}));

function sharedBook(id: string, title: string): PublicBookPreview {
  return {
    id,
    title,
    summary: "",
    publishedAt: "2026-12-16T00:00:00.000Z",
    pageCount: 1,
    pages: [
      { kind: "cover", page: 0, text: title, imageUrl: `/api/public-books/${id}/cover.webp` },
      { kind: "inner", page: 1, text: `${title}的正文` },
    ],
  };
}

describe("home shelf", () => {
  it("shows shared books in order and drops the built-in samples", () => {
    const html = renderToStaticMarkup(createElement(Landing, {
      locale: "zh",
      publicBooks: [sharedBook("new", "最新的公开绘本"), sharedBook("old", "更早的公开绘本")],
    }));
    expect(html.indexOf("最新的公开绘本")).toBeLessThan(html.indexOf("更早的公开绘本"));
    expect(html).toContain("/api/public-books/new/cover.webp");
    expect(html).not.toContain("小云朵勇敢飞");
    expect(html).not.toContain("月亮灯晚安");
    expect(html).not.toContain("花园里的小邮差");
  });

  it("keeps the three built-in books while nothing is shared", () => {
    const html = renderToStaticMarkup(createElement(Landing, { locale: "zh", publicBooks: [] }));
    expect(html).toContain("小云朵勇敢飞");
    expect(html).toContain("月亮灯晚安");
    expect(html).toContain("花园里的小邮差");
  });
});
