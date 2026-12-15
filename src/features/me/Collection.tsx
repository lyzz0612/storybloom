"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BookOpen, Files, PenNib, Trash } from "@phosphor-icons/react";
import { stories, drafts, books } from "@/lib/client-content";
import { loadPositions, type ReadingPosition } from "@/features/reader/progress";
import AdaptivePanel from "@/shell/AdaptivePanel";
import { Button, EmptyState, IconButton, List, ListRow, PageHeader, Toast } from "@/ui";
import styles from "./Collection.module.css";

const kinds = {
  stories: { label: "故事", icon: PenNib, remove: stories.remove, note: "已创建的草稿不受影响。", empty: "写下新故事，或从已有灵感开始。" },
  drafts: { label: "草稿", icon: Files, remove: drafts.remove, note: "草稿的所有修订都会删除，已发布的绘本不受影响。", empty: "为故事生成分镜，或从绘本复制一份草稿。" },
  books: { label: "绘本", icon: BookOpen, remove: books.remove, note: "这本绘本的插画和文字将被永久删除，草稿不受影响。", empty: "发布草稿后，就能在这里翻阅绘本。" },
};
type Kind = keyof typeof kinds;
type Item = { id: string; title: string; href: string; date: string; detail: string; cover?: string };

async function load(kind: Kind): Promise<Item[]> {
  switch (kind) {
    case "stories": return (await stories.list()).map(s => ({
      id: s.id, title: s.title, href: `/create/story/${s.id}`, date: s.updatedAt,
      detail: `${s.text.length} 字 · ${s.hasDraft ? "已有草稿" : "尚未创建草稿"}`,
    }));
    case "drafts": return (await drafts.summaries()).map(d => ({
      id: d.id, title: d.title, href: `/drafts/${d.id}`, date: d.updatedAt,
      detail: `${d.pageCount} 页内文 · 插画 ${d.completePages}/${d.pageCount + 2} · ${d.published ? "已发布" : "未发布"}`,
    }));
    case "books": return (await books.list()).map(b => ({
      id: b.id, title: b.title, href: `/books/${b.id}`, date: b.publishedAt ?? b.createdAt,
      detail: `${b.pageCount} 页内文 · ${b.isPublic ? "已公开到首页 · " : ""}翻开绘本`, cover: b.pages.find(p => p.kind === "cover")?.imageUrl,
    }));
  }
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

export default function Collection({ kind }: { kind: Kind }) {
  const { label, icon: Icon, remove, note, empty } = kinds[kind];
  const [items, setItems] = useState<Item[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [positions, setPositions] = useState<ReadingPosition[] | null>([]);

  useEffect(() => {
    let active = true;
    setFailed(false);
    load(kind).then(rows => { if (active) setItems(rows); }, () => { if (active) setFailed(true); });
    if (kind === "books") loadPositions().then(rows => { if (active) setPositions(rows); }, () => { if (active) setPositions(null); });
    return () => { active = false; };
  }, [kind, attempt]);

  async function deleteItem() {
    if (!selected || deleting) return;
    setDeleting(true);
    setError("");
    try {
      await remove(selected.id);
      setItems(rows => rows?.filter(item => item.id !== selected.id) ?? null);
      setSelected(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除失败，请稍后重试。");
    } finally {
      setDeleting(false);
    }
  }

  const recent = kind !== "books" || !items ? [] : (positions || [])
    .filter(position => !position.completed)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .flatMap(position => {
      const book = items.find(item => item.id === position.bookId);
      return book ? [{ book, position }] : [];
    }).slice(0, 3);

  return <main className={styles.container}>
    <PageHeader title={`我的${label}`} />
    {kind === "books" && !positions && <Toast tone="error">暂时无法读取进度。<Button variant="ghost" onClick={() => setAttempt(n => n + 1)}>重试</Button></Toast>}
    {recent.length > 0 && <>
      <section aria-label="最近阅读">
        <h2 className={styles.heading}>最近阅读</h2>
        <div className={styles.recent}>{recent.map(({ book, position }) => <Link key={book.id} href={book.href}>
          {book.cover && <Image src={book.cover} alt="" width={58} height={72} className={styles.cover} />}
          <span><strong>{book.title}</strong>
            <progress aria-label={`《${book.title}》阅读进度`} value={position.percent} max={100} />
            <small>继续阅读 · {Math.round(position.percent)}%</small>
          </span>
        </Link>)}</div>
      </section>
      <h2 className={styles.heading}>全部绘本</h2>
    </>}
    {failed ? <EmptyState title={`${label}读取失败`} action={<Button onClick={() => setAttempt(n => n + 1)}>重试</Button>} />
      : !items ? <p role="status">正在读取{label}…</p>
      : !items.length ? <EmptyState title={`还没有${label}`} description={empty} icon={<Icon weight="duotone" />}
        action={<Link href="/create" className={styles.create}>去创建</Link>} />
      : <List aria-label={`我的${label}`}>
        {items.map(item => <ListRow key={item.id} href={item.href}
          leading={item.cover ? <Image src={item.cover} alt="" width={68} height={80} className={styles.cover} />
            : <Icon size={29} weight="duotone" aria-hidden className={styles.symbol} />}
          trailing={<IconButton label={`删除${label}《${item.title}》`} className={styles.delete}
            onClick={() => { setError(""); setSelected(item); }}><Trash aria-hidden /></IconButton>}>
          <strong>{item.title}</strong>
          <span className={styles.detail}>{item.detail}</span>
          <time className={styles.date} dateTime={item.date}>{dateFormat.format(new Date(item.date))} {kind === "books" ? "发布" : "更新"}</time>
        </ListRow>)}
      </List>}
    {selected && <AdaptivePanel title={`删除${label}`} onClose={() => { if (!deleting) setSelected(null); }}>
      <p className={styles.warning}>确定删除《{selected.title}》吗？{note}</p>
      {error && <Toast tone="error">{error}</Toast>}
      <div className={styles.actions}>
        <Button variant="secondary" disabled={deleting} onClick={() => setSelected(null)}>取消</Button>
        <Button variant="danger" busy={deleting} onClick={deleteItem}>{deleting ? "正在删除…" : "确认删除"}</Button>
      </div>
    </AdaptivePanel>}
  </main>;
}
