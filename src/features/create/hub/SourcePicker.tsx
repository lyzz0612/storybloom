"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BookOpen, Files, Lightbulb, PenNib } from "@phosphor-icons/react";
import { books, drafts, inspirations, stories } from "@/lib/client-content";
import type { Inspiration } from "@/lib/inspirations/inspiration-model";
import AdaptivePanel from "@/shell/AdaptivePanel";
import { Button, EmptyState, Field, List, ListRow, PageHeader, Toast } from "@/ui";
import { stageInspiration } from "../session";
import styles from "./Hub.module.css";

const sources = {
  inspirations: { title: "灵感", hint: "选择一条灵感，作为这次写故事的参考。", icon: Lightbulb },
  stories: { title: "故事", hint: "选好故事后，就可以为它生成分镜。", icon: PenNib },
  drafts: { title: "草稿", hint: "打开一份草稿，接着上次的位置编辑。", icon: Files },
  books: { title: "绘本", hint: "选择一本绘本，复制成可编辑的草稿。", icon: BookOpen },
};
type Source = keyof typeof sources;
type Item = { id: string; title: string; info: string; image?: string; inspiration?: Inspiration };

const when = (iso: string) => new Date(iso).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });

async function loadItems(kind: Source): Promise<Item[]> {
  switch (kind) {
    case "inspirations": return (await inspirations.list()).map(item => ({
      id: item.id, title: item.statement, info: `${item.occurredOn} · ${item.childName}`,
      image: item.photos[0]?.url, inspiration: item,
    }));
    case "stories": return (await stories.list()).map(item => ({
      id: item.id, title: item.title, info: `${item.text.length} 字 · ${when(item.updatedAt)} 编辑${item.hasDraft ? " · 已有草稿" : ""}`,
    }));
    case "drafts": return (await drafts.summaries()).map(item => ({
      id: item.id, title: item.title,
      info: `${item.published ? "已发布" : "未发布"} · ${when(item.updatedAt)} 编辑 · 插画 ${item.completePages}/${item.pageCount + 2}`,
    }));
    case "books": return (await books.list()).map(item => ({
      id: item.id, title: item.title, info: `${item.pageCount} 页内文 · ${when(item.publishedAt ?? item.createdAt)} 发布`,
      image: item.pages.find(p => p.kind === "cover")?.imageUrl,
    }));
  }
}

export default function SourcePicker({ kind }: { kind: Source }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [query, setQuery] = useState("");
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [book, setBook] = useState<Item | null>(null);
  const [copying, setCopying] = useState(false);
  const { title, hint, icon: Icon } = sources[kind];
  useEffect(() => {
    let active = true;
    loadItems(kind).then(rows => { if (active) setItems(rows); }, () => {
      if (active) setError(`${title}读取失败，请稍后重试。`);
    });
    return () => { active = false; };
  }, [attempt, kind, title]);

  function choose(item: Item) {
    const id = encodeURIComponent(item.id);
    if (item.inspiration) {
      stageInspiration(item.inspiration);
      router.push("/create/story/new");
    } else if (kind === "stories") router.push(`/create/story/${id}?board=1`);
    else if (kind === "drafts") router.push(`/drafts/${id}`);
    else setBook(item);
  }

  async function copyBook() {
    if (!book || copying) return;
    setCopying(true);
    setError("");
    try {
      const draft = await drafts.fromBook(book.id);
      router.replace(`/drafts/${draft.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建草稿失败，请重试。");
      setCopying(false);
    }
  }

  const search = query.trim().toLocaleLowerCase();
  const visible = items?.filter(item => `${item.title} ${item.info} ${item.inspiration?.note ?? ""}`.toLocaleLowerCase().includes(search));
  return <main className={styles.picker}>
    <PageHeader title={`选择${title}`} description={hint} />
    {!items ? error ? <EmptyState title={error} action={<Button onClick={() => { setError(""); retry(n => n + 1); }}>重新加载</Button>} />
      : <p role="status">正在读取{title}…</p> : !items.length ? <EmptyState icon={<Icon />} title={`还没有${title}`} /> : <>
      <Field label={`搜索${title}`}><input type="search" placeholder={kind === "inspirations" ? "输入孩子的名字、日期或关键词" : "输入标题或关键词"}
        value={query} onChange={e => setQuery(e.target.value)} /></Field>
      {visible?.length ? <List className={styles.results}>{visible.map(item => (
        <ListRow key={item.id} onClick={() => choose(item)} leading={item.image
          ? <Image className={styles.thumbnail} src={item.image} alt="" width={58} height={58} unoptimized />
          : <Icon size={28} className={styles.symbol} aria-hidden />}>
          <strong>{item.title}</strong><small className={styles.meta}>{item.info}</small>
        </ListRow>
      ))}</List> : <EmptyState title={`没有匹配的${title}`} action={<Button variant="secondary" onClick={() => setQuery("")}>清空搜索</Button>} />}
    </>}
    {book && <AdaptivePanel title="编辑已有绘本" onClose={() => { if (!copying) { setBook(null); setError(""); } }}>
      <p className={styles.copy}>将基于《{book.title}》创建新草稿，原绘本不会被修改。</p>
      {error && <Toast tone="error">{error}</Toast>}
      <div className={styles.actions}>
        <Button variant="secondary" disabled={copying} onClick={() => { setBook(null); setError(""); }}>取消</Button>
        <Button busy={copying} onClick={copyBook}>{copying ? "正在复制…" : "创建新草稿"}</Button>
      </div>
    </AdaptivePanel>}
  </main>;
}
