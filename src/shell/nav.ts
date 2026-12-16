export const desktopQuery = "(min-width:1024px)";
export const shellScript = `document.documentElement.dataset.shell=matchMedia('${desktopQuery}').matches?'desktop':'mobile'`;

export const rootNavigation = [
  { id: "create", label: "创作", href: "/create", icon: "pen" },
  { id: "books", label: "绘本", href: "/me/books", icon: "book" },
  { id: "me", label: "我的", href: "/me", icon: "user" },
] as const;

export type RootItem = (typeof rootNavigation)[number];

const booksRoot = rootNavigation[1];

export function activeRoot(pathname: string): RootItem {
  const [, section, child] = pathname.split("/");
  if (section === "books" || (section === "me" && child === "books")) return booksRoot;
  return rootNavigation.find(item => item.id === section) ?? rootNavigation[0];
}

const titles: Record<string, string> = {
  "/me/inspirations": "我的灵感",
  "/me/stories": "我的故事",
  "/me/drafts": "我的草稿",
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
  if (section === "inspirations") {
    return { root, title: !child ? "灵感" : child === "new" ? "记录灵感" : "灵感详情",
      back: child ? "/inspirations" : "/create" };
  }
  if (section === "books") return { root, title: child ? "阅读绘本" : root.label, back: child ? root.href : null };
  if (section === "me" && child === "books") return { root, title: root.label, back: null };
  if (!child) return { root, title: root.label, back: null };
  if (section === "drafts") return { root, title: "编辑草稿", back: "/me/drafts" };
  return { root, title: titles[parent] || root.label, back: id && section === "me" ? parent : root.href };
}
