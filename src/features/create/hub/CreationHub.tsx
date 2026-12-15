"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, CaretRight, ClockCounterClockwise, Files, Lightbulb, PenNib, Sparkle } from "@phosphor-icons/react";
import { drafts, stories } from "@/lib/client-content";
import { Button, EmptyState, List, ListRow } from "@/ui";
import DesktopDrawer from "@/shell/DesktopDrawer";
import MobileSheet from "@/shell/MobileSheet";
import { useShell } from "@/shell/useShell";
import { readCreationTask, stageInspiration } from "../session";
import { Sketch } from "./Sketch";
import styles from "./Hub.module.css";

const choices = {
  story: [
    { label: "从灵感创建", note: "选一条生活记录，让它成为故事的开头。", icon: Lightbulb, source: "inspirations" },
    { label: "直接创建", note: "自己写，或粘贴已经写好的故事。", icon: PenNib, source: null },
  ],
  draft: [
    { label: "从故事创建", note: "选择故事，完成分镜后生成草稿。", icon: PenNib, source: "stories" },
    { label: "编辑已有草稿", note: "接着调整分镜、文字和插画。", icon: Files, source: "drafts" },
    { label: "编辑已有绘本", note: "复制为新草稿，保留原绘本。", icon: BookOpen, source: "books" },
  ],
};

type Entry = keyof typeof choices;

export default function CreationHub() {
  const [entry, setEntry] = useState<Entry | null>(null);
  const router = useRouter();
  const Panel = useShell() === "mobile" ? MobileSheet : DesktopDrawer;
  return <>
    <div className={styles.entries}>
      {(["story", "draft"] as const).map(kind => {
        const title = kind === "story" ? "创建故事" : "创建草稿";
        return <button key={kind} type="button" className={styles.entry} data-kind={kind}
          onClick={() => setEntry(kind)} aria-label={title} aria-haspopup="dialog" aria-expanded={entry === kind}>
          <Sketch kind={kind} />
          <strong>{title}</strong>
          <span>{kind === "story" ? "从灵感开始，或直接写下故事" : "为故事分镜，或接着制作绘本"}</span>
          <ArrowRight size={28} aria-hidden />
        </button>;
      })}
      <Link href="/inspirations" className={styles.entry} data-kind="inspirations">
        <Lightbulb className={styles.mark} size={96} weight="duotone" aria-hidden />
        <strong>管理灵感</strong>
        <span>按日期回顾、筛选，或补记孩子生活里的小事。</span>
        <CaretRight size={28} aria-hidden />
      </Link>
    </div>
    <RecentWork />
    {entry && <Panel title={entry === "story" ? "创建故事" : "创建草稿"} onClose={() => setEntry(null)}>
      <List>{choices[entry].map(({ label, note, icon: Icon, source }) => (
        <ListRow key={label} leading={<Icon className={styles.symbol} size={26} aria-hidden />}
          onClick={() => {
            setEntry(null);
            if (!source) stageInspiration(null);
            router.push(source ? `/create/select/${source}` : "/create/story/new");
          }}>
          <strong>{label}</strong><small className={styles.meta}>{note}</small>
        </ListRow>
      ))}</List>
    </Panel>}
  </>;
}

function useWork<T>(load: () => Promise<T[]>) {
  const [rows, setRows] = useState<T[]>([]);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus("loading");
    load().then(data => {
      if (active) { setRows(data); setStatus("ready"); }
    }, () => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [load, attempt]);
  return { rows, status, reload: () => retry(value => value + 1) };
}

function RecentWork() {
  const writing = useWork(stories.list);
  const drawing = useWork(drafts.summaries);
  const [task, setTask] = useState<ReturnType<typeof readCreationTask>>(null);
  useEffect(() => { setTask(readCreationTask()); }, []);
  const recent = [
    ...writing.rows.filter(s => !s.hasDraft && s.text.trim() && s.id !== task?.storyId).map(s => ({
      ...s, href: `/create/story/${s.id}`, detail: `故事 · ${s.text.length} 字`, icon: PenNib,
    })),
    ...drawing.rows.filter(d => !d.published).map(d => ({
      ...d, href: `/drafts/${d.id}`, detail: `草稿 · ${d.pageCount} 页内文`, icon: Files,
    })),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const taskTitle = writing.rows.find(s => s.id === task?.storyId)?.title;
  return <section className={styles.recent} aria-labelledby="recent-work">
    <h2 id="recent-work">进行中的工作</h2>
    {(task || recent.length > 0) && <List>
      {task && <ListRow href={`/create/story/${encodeURIComponent(task.storyId)}?resume=1`}
        leading={<Sparkle className={styles.symbol} size={24} aria-hidden />}>
        <strong>正在生成{task.kind === "story" ? "故事" : "分镜"}</strong>
        <small className={styles.meta}>{taskTitle || "查看进度"}</small>
      </ListRow>}
      {recent.map(({ id, title, href, detail, updatedAt, icon: Icon }) => (
        <ListRow key={id} href={href} leading={<Icon className={styles.symbol} size={24} aria-hidden />}
          trailing={<CaretRight className={styles.caret} size={16} aria-hidden />}>
          <strong>{title}</strong>
          <small className={styles.meta}>{detail} · {new Date(updatedAt).toLocaleDateString("zh-CN")} 编辑</small>
        </ListRow>
      ))}
    </List>}
    {[writing, drawing].map(({ status, reload }, index) => {
      const name = index === 0 ? "故事" : "草稿";
      if (status === "ready") return null;
      return <div key={name} className={styles.notice} role="status">{status === "loading" ? `正在读取${name}…` : <>
        {name}读取失败<Button variant="ghost" onClick={reload}>重试</Button>
      </>}</div>;
    })}
    {!task && !recent.length && writing.status === "ready" && drawing.status === "ready" &&
      <EmptyState icon={<ClockCounterClockwise />} title="还没有进行中的创作" description="保存故事或草稿后，可以从这里继续。" />}
  </section>;
}
