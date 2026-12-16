import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { activeRoot, desktopQuery, pageInfo, rootNavigation, shellScript } from "@/shell/nav";
import AppShell from "@/shell/AppShell";

vi.mock("next/navigation", () => ({ usePathname: () => "/me/books", useRouter: () => ({}) }));
vi.mock("next/link", () => ({ default: "a" }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("application shell", () => {
  it("maps each detail route to a root and supplies direct-entry back targets", () => {
    expect(activeRoot("/create/story/new").id).toBe("create");
    expect(activeRoot("/inspirations/123").id).toBe("create");
    expect(activeRoot("/me/inspirations").id).toBe("me");
    expect(activeRoot("/me/books").id).toBe("books");
    expect(activeRoot("/books/b").id).toBe("books");
    expect(activeRoot("/me").id).toBe("me");
    expect(pageInfo("/inspirations").back).toBe("/create");
    expect(pageInfo("/inspirations/123").back).toBe("/inspirations");
    expect(pageInfo("/me/books").back).toBeNull();
    expect(pageInfo("/books/b").back).toBe("/me/books");
    expect(pageInfo("/drafts/d").back).toBe("/me/drafts");
  });

  it.each([390, 1023, 1024, 1280])("uses the same single navigation and hydration markup at %ipx", width => {
    const error = vi.spyOn(console, "error");
    const markup = () => renderToString(createElement(AppShell, { children: "单一内容区" }));
    const initial = markup();
    const document = { documentElement: { dataset: { shell: "" } } };
    const matchMedia = vi.fn(() => ({ matches: width >= 1024 }));
    runInNewContext(shellScript, { document, matchMedia });
    expect(matchMedia).toHaveBeenCalledWith(desktopQuery);
    expect(document.documentElement.dataset.shell).toBe(width >= 1024 ? "desktop" : "mobile");
    vi.stubGlobal("window", { matchMedia, document });
    expect(markup()).toBe(initial);
    expect(initial.match(/<nav /g)).toHaveLength(1);
    expect(initial.match(/aria-current="page"/g)).toHaveLength(1);
    expect(initial.match(/单一内容区/g)).toHaveLength(1);
    const links = initial.split("<nav ")[1].split("</nav>")[0];
    expect(rootNavigation.map(i => i.label)).toEqual(["创作", "绘本", "我的"]);
    expect([...links.matchAll(/href="([^"]+)"/g)].map(m => m[1])).toEqual(rootNavigation.map(i => i.href));
    expect(error).not.toHaveBeenCalled();
  });
});
