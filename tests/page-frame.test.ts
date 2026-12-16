import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: (props: { src?: string; alt?: string }) => createElement("img", { src: props.src, alt: props.alt }),
}));

import PageFrame from "@/components/book/PageFrame";

const tokens = {
  paper: "#ffffff",
  ink: "#3b322c",
  accent: "#b79b7f",
  font: "serif" as const,
  sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
};

describe("PageFrame", () => {
  it("renders the custom label text and hides empty labels", () => {
    const cover = renderToStaticMarkup(createElement(PageFrame, {
      variant: "cover", tokens, label: { text: "我的书房", note: "自制绘本" }, title: "标题", summary: "简介",
    }));
    expect(cover).toContain("我的书房");
    expect(cover).not.toContain("自制绘本");
    expect(cover).not.toContain("StoryBloom");

    const back = renderToStaticMarkup(createElement(PageFrame, {
      variant: "back", tokens, label: { text: "我的书房", note: "自制绘本" }, text: "完",
    }));
    expect(back).toContain("我的书房");
    expect(back).toContain("自制绘本");

    const hidden = renderToStaticMarkup(createElement(PageFrame, {
      variant: "back", tokens, label: { text: "", note: "" }, text: "完",
    }));
    expect(hidden).not.toContain("StoryBloom");
    expect(hidden).not.toContain("家庭自制绘本");
  });

  it("writes the snapshot font sizes into the page CSS variables", () => {
    const html = renderToStaticMarkup(createElement(PageFrame, {
      variant: "inner",
      tokens: { ...tokens, sizes: { body: 15, coverTitle: 30, coverSummary: 12, backText: 16, brand: 11 } },
      label: { text: "", note: "" },
      text: "这一页",
    }));
    expect(html).toContain("--page-size-body:3.575cqw");
    expect(html).toContain("--page-size-cover-title:7.151cqw");
    expect(html).toContain("--page-size-back-text:3.814cqw");
    expect(html).toContain("--page-size-brand:2.622cqw");
    expect(html).toContain("--page-size-cover-summary:2.860cqw");
  });

  it("puts the cover and the back-cover image into the same art slot", () => {
    const cover = renderToStaticMarkup(createElement(PageFrame, {
      variant: "cover", tokens, label: { text: "我的书房", note: "" }, title: "标题", imageUrl: "/cover.webp",
    }));
    const back = renderToStaticMarkup(createElement(PageFrame, {
      variant: "back", tokens, label: { text: "我的书房", note: "" }, text: "完", imageUrl: "/back.webp",
    }));

    // The shared `pageArt` slot carries the full-bleed geometry for both pages;
    // the variant class only adds its own placeholder tint.
    expect(cover).toMatch(/class="[^"]*_pageArt_\w+ _coverArt_\w+"/);
    expect(back).toMatch(/class="[^"]*_pageArt_\w+ _backArt_\w+"/);
  });

  it("keeps the back-cover art free of its own size or inset overrides", () => {
    const css = readFileSync(new URL("../src/components/book/PageFrame.module.css", import.meta.url), "utf8");
    const rule = (selector: string) => {
      const match = new RegExp(`\\${selector}[^{]*\\{([^}]*)\\}`).exec(css);
      expect(match, selector).toBeTruthy();
      return match![1];
    };

    expect(rule(".pageArt")).toContain("inset: 0");
    expect(rule(".pageArt img")).toContain("object-fit: cover");
    // Any size, inset or margin here would make the back cover smaller than the cover.
    const backArt = rule(".backArt");
    expect(backArt).not.toMatch(/width|height|aspect-ratio|inset|margin/);
  });
});
