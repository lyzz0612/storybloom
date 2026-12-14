"use client";

import { useRef, useState, type PointerEvent } from "react";
import Image from "next/image";
import { DotsSixVertical, ImageSquare, Plus, Trash } from "@phosphor-icons/react";
import { BOOK_INNER_PAGE_MAX, BOOK_INNER_PAGE_MIN } from "@/lib/books/book-model";
import type { DraftPage } from "@/lib/drafts/draft-model";
import { Button, Field, IconButton } from "@/ui";
import { insertPage, removePage, reorder } from "./board";
import styles from "./Panels.module.css";

type Props = {
  pages: DraftPage[]; onChange: (pages: DraftPage[]) => void; onSelect: (index: number) => void;
  onRebuild: (instruction: string) => void; generating: boolean; disabled: boolean;
};
const states = { empty: "待生成", pending: "生成中", failed: "失败", complete: "已完成" };

export default function Storyboard({ pages, onChange, onSelect, onRebuild, generating, disabled }: Props) {
  const count = pages.length - 2;
  const [instruction, setInstruction] = useState("");
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);

  function target(y: number) {
    let nearest = 1, distance = Infinity;
    for (let i = 1; i <= count; i++) {
      const box = list.current!.children[i].getBoundingClientRect();
      const delta = Math.abs(y - box.top - box.height / 2);
      if (delta < distance) { nearest = i; distance = delta; }
    }
    return nearest;
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const y = event.clientY;
    if (y < 90 || y > window.innerHeight - 96) window.scrollBy(0, y < 90 ? -22 : 22);
    const to = target(y);
    if (to !== drag.to) setDrag({ ...drag, to });
  }

  function rebuild() {
    if (confirm("让 AI 重新编排内页文字和所有画面描述？已有插画将保留在当前页。")) onRebuild(instruction.trim());
  }

  return <section className={styles.stack} aria-label="分镜列表">
    <Field label="分镜要求（选填）"><textarea rows={2} maxLength={1000} value={instruction}
      placeholder="例如：在故事高潮处拉近镜头，结尾用远景。" onChange={e => setInstruction(e.target.value)} /></Field>
    <div className={styles.bar}>
      <strong>{count} 页内文</strong>
      <Button variant="secondary" onClick={rebuild} busy={generating} disabled={disabled || !pages.some(p => p.kind === "inner" && p.text.trim())}>{generating ? "AI 正在生成分镜…" : "重新生成分镜"}</Button>
      <Button onClick={() => onChange(insertPage(pages))} disabled={count >= BOOK_INNER_PAGE_MAX}><Plus />新增一页</Button>
    </div>
    <small className={styles.note}>拖动内页左侧手柄调整顺序，或聚焦手柄后按上下方向键。点击分镜编辑页面。</small>
    <ol ref={list} className={styles.board}>{pages.map((p, index) => {
      const inner = p.kind === "inner";
      const label = inner ? `第 ${index} 页` : p.kind === "cover" ? "封面" : "封底";
      return <li key={p.id} className={styles.row} data-origin={drag?.from === index} data-target={drag?.to === index}>
        {inner ? <IconButton className={styles.handle} label={`拖动${label}`} disabled={count === 1}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({ from: index, to: index });
          }} onPointerMove={move} onLostPointerCapture={() => setDrag(null)}
          onPointerUp={e => {
            if (drag && e.currentTarget.hasPointerCapture(e.pointerId)) {
              const to = target(e.clientY);
              if (to !== index) onChange(reorder(pages, index, to));
              setDrag(null);
            }
          }} onKeyDown={e => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            const next = reorder(pages, index, index + (e.key === "ArrowUp" ? -1 : 1));
            if (next !== pages) onChange(next);
          }}><DotsSixVertical size={22} /></IconButton> : <span className={styles.spacer} />}
        <button className={styles.scene} type="button" onClick={() => onSelect(index)}>
          {p.imageUrl ? <Image width={54} height={54} alt="" src={p.imageUrl} unoptimized /> : <ImageSquare size={32} aria-hidden />}
          <span><small>{label} · {states[p.imageStatus]}</small><strong>{p.description || "尚未填写画面描述"}</strong></span>
        </button>
        {inner && <IconButton label={`删除${label}`} disabled={count <= BOOK_INNER_PAGE_MIN || p.imageStatus === "pending"}
          onClick={() => { if (confirm(`删除${label}？本页文字和插画都会丢失。`)) onChange(removePage(pages, index)); }}><Trash /></IconButton>}
      </li>;
    })}</ol>
  </section>;
}
