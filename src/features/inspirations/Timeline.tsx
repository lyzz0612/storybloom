"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CaretRight, FlowerLotus, Plus } from "@phosphor-icons/react";
import { inspirations } from "@/lib/client-content";
import type { Inspiration } from "@/lib/inspirations/inspiration-model";
import DesktopDrawer from "@/shell/DesktopDrawer";
import { useShell } from "@/shell/useShell";
import { Button, EmptyState, Field, PageHeader, Toast } from "@/ui";
import { Entry } from "./Entry";
import styles from "./Inspiration.module.css";

export default function Timeline({ personal = false }: { personal?: boolean }) {
  const router = useRouter();
  const shell = useShell();
  const [rows, setRows] = useState<Inspiration[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [child, setChild] = useState("");
  const [month, setMonth] = useState("");
  const [entry, setEntry] = useState<Inspiration | "new" | null>(null);

  useEffect(() => {
    let active = true;
    setError(false);
    inspirations.list().then(items => { if (active) setRows(items); }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [attempt]);

  function open(item: Inspiration | "new") {
    if (shell === "desktop") setEntry(item);
    else router.push(`/inspirations/${item === "new" ? item : item.id}`);
  }

  const groups = new Map<string, Inspiration[]>();
  const names = new Set<string>();
  const months = new Set<string>();
  for (const row of rows || []) {
    names.add(row.childName);
    months.add(row.occurredOn.slice(0, 7));
    if ((child && row.childName !== child) || !row.occurredOn.startsWith(month)) continue;
    const day = groups.get(row.occurredOn) || [];
    day.push(row);
    groups.set(row.occurredOn, day);
  }

  return <main className={styles.timeline}>
    <PageHeader title={personal ? "我的灵感" : "灵感"} description="按发生日期，收藏孩子生活里的小事。"
      actions={!personal && <Button onClick={() => open("new")}><Plus aria-hidden />记录一条灵感</Button>} />
    {error ? <Toast tone="error">灵感读取失败。<Button variant="ghost" onClick={() => setAttempt(n => n + 1)}>重试</Button></Toast>
      : !rows ? <p role="status">正在读取灵感…</p>
      : !rows.length ? <EmptyState title="还没有灵感" icon={<FlowerLotus size={40} />}
        action={personal ? <Link href="/inspirations">去灵感页</Link> : <Button variant="secondary" onClick={() => open("new")}>记录第一条灵感</Button>} />
      : <>
        <div className={styles.filters}>
          <Field label="按孩子筛选"><select value={child} onChange={e => setChild(e.target.value)}>
            <option value="">所有孩子</option>{[...names].map(name => <option key={name}>{name}</option>)}
          </select></Field>
          <Field label="按月份筛选"><select value={month} onChange={e => setMonth(e.target.value)}>
            <option value="">全部月份</option>{[...months].map(key => <option key={key}>{key}</option>)}
          </select></Field>
        </div>
        {!groups.size && <EmptyState title="这段时间还没有记录" action={<Button variant="secondary" onClick={() => { setChild(""); setMonth(""); }}>清除筛选</Button>} />}
        {[...groups].map(([date, items]) => <section className={styles.day} key={date}>
          <time dateTime={date}><strong>{date.slice(8)}</strong>{date.slice(0, 7)}</time>
          <div className={styles.cards}>{items.map(item => <button className={styles.card} key={item.id} onClick={() => open(item)}>
            {item.photos.length > 0 && <Image width={74} height={74} alt="" src={item.photos[0].url} />}
            <span><small>{item.childName} · {item.photos.length ? `${item.photos.length} 张照片` : "文字记录"}</small>
              <strong>{item.statement}</strong></span><CaretRight aria-hidden />
          </button>)}</div>
        </section>)}
      </>}
    {entry && <DesktopDrawer title={entry === "new" ? "记录灵感" : "灵感详情"} onClose={() => setEntry(null)}>
      <Entry item={entry === "new" ? null : entry} onDone={() => {
        setEntry(null); setChild(""); setMonth(""); setAttempt(n => n + 1);
      }} />
    </DesktopDrawer>}
  </main>;
}
