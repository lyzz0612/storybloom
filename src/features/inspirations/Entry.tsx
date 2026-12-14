"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { stageInspiration } from "@/features/create/session";
import { inspirations } from "@/lib/client-content";
import type { Inspiration } from "@/lib/inspirations/inspiration-model";
import { Button, Toast } from "@/ui";
import InspirationForm from "./InspirationForm";
import styles from "./Inspiration.module.css";

export function InspirationPage({ id }: { id: string }) {
  const router = useRouter();
  const [item, setItem] = useState<Inspiration | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (id === "new") return;
    let active = true;
    inspirations.get(id).then(row => { if (active) setItem(row); }, cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [id]);
  return <main className={styles.detail}>
    {error ? <Toast tone="error">{error}</Toast> : item || id === "new"
      ? <Entry item={item} onDone={() => router.replace("/inspirations")} />
      : <p role="status">正在读取灵感…</p>}
  </main>;
}

export function Entry({ item, onDone }: { item: Inspiration | null; onDone: () => void }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  if (!item || editing) return <InspirationForm item={item} onDone={onDone} onCancel={item ? () => setEditing(false) : undefined} />;

  async function remove(record: Inspiration) {
    if (!window.confirm("确定删除这条灵感和现场照片？已保存的故事不受影响。")) return;
    setDeleting(true);
    try { await inspirations.remove(record.id); onDone(); }
    catch { setDeleting(false); setError("删除失败，请稍后重试。"); }
  }

  return <article className={styles.entry}>
    <small>{item.childName} · {item.occurredOn}</small>
    <h2>{item.statement}</h2>
    {item.photos.map(photo => <Image key={photo.id} src={photo.url} alt={photo.name} width={600} height={420} />)}
    <dl>{[["家长补充", item.note], ["确认的事实", item.facts], ["允许的想象", item.allowedImaginations],
      ["阅读阶段", item.readingStage && `${item.readingStage} 岁`]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || "未填写"}</dd></div>)}</dl>
    {error && <Toast tone="error">{error}</Toast>}
    <div className={styles.tools}>
      <Button variant="secondary" disabled={deleting} onClick={() => setEditing(true)}>编辑</Button>
      <Button variant="ghost" busy={deleting} onClick={() => remove(item)}>删除</Button>
    </div>
    <footer className={styles.bottom}><Button disabled={deleting} onClick={() => {
      stageInspiration(item); router.push("/create/story/new");
    }}>从这条灵感创建故事</Button></footer>
  </article>;
}
