import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IconButton, Tabs } from "@/ui";
import CreationHub from "@/features/create/hub/CreationHub";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

describe("workspace controls", () => {
  it("names the two creation actions and links inspiration management from the hub", () => {
    const html = renderToStaticMarkup(createElement(CreationHub));
    expect(html).toContain('aria-label="创建故事"');
    expect(html).toContain('aria-label="创建草稿"');
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(2);
    expect(html).toContain('href="/inspirations"');
    expect(html).not.toContain("创建灵感");
  });

  it("announces page buttons even when only the pictogram is visible", () => {
    const html = renderToStaticMarkup(createElement(IconButton, { label: "下一页", children: "→" }));
    expect(html).toContain('aria-label="下一页"');
  });

  it("exposes the active draft tab and its panel", () => {
    const html = renderToStaticMarkup(createElement(Tabs, { label: "草稿工作区", value: "pages",
      options: [{ label: "分镜", value: "board" }, { label: "页面", value: "pages" }],
      onChange: () => {}, children: "页面文字" }));
    expect(html).toContain('role="tabpanel"');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain("页面文字");
  });
});
