export const desktopQuery = "(min-width:1024px)";
export const shellScript = `document.documentElement.dataset.shell=matchMedia('${desktopQuery}').matches?'desktop':'mobile'`;

export const rootNavigation = [
  { id: "create", label: "创作", href: "/create", icon: "pen" },
  { id: "inspirations", label: "灵感", href: "/inspirations", icon: "bulb" },
  { id: "me", label: "我的", href: "/me", icon: "user" },
] as const;

export type RootItem = (typeof rootNavigation)[number];

export function activeRoot(pathname: string): RootItem {
  const section = pathname.split("/")[1];
  return rootNavigation.find(item => item.id === section)
    ?? rootNavigation[section === "books" ? 2 : 0];
}

const titles: Record<string, string> = {
  "/me/inspirations": "我的灵感",
  "/me/stories": "我的故事",
  "/me/drafts": "我的草稿",
  "/me/books": "我的绘本",
  "/me/characters": "我的角色",
  "/me/settings": "设置",
  "/create/story": "创作故事",
  "/create/draft": "创建草稿",
  "/create/select": "选择素材",
};

export function pageInfo(pathname: string) {
  const root = activeRoot(pathname);
  const [, section, child, id] = pathname.split("/");
  const parent = `/${section}/${child}`;
  if (!child) return { root, title: root.label, back: null };
  if (section === "books") return { root, title: "阅读绘本", back: "/me/books" };
  if (section === "drafts") return { root, title: "编辑草稿", back: "/me/drafts" };
  if (section === "inspirations") {
    return { root, title: child === "new" ? "记录灵感" : "灵感详情", back: root.href };
  }
  return { root, title: titles[parent] || root.label, back: id && section === "me" ? parent : root.href };
}
