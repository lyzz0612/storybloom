"use client";

import { useState } from "react";
import {
  BOOK_FONT_STACKS,
  BOOK_PAGE_ELEMENT_IDS,
  BOOK_PAGE_ELEMENT_LABELS,
  bookElementSizeLimits,
  bookPageElements,
  isValidBookColor,
  type BookElementOverride,
  type BookElementOverrides,
  type BookPageElementId,
  type BookPageKind,
  type BookPageSnapshot,
} from "@/lib/book-layout";
import type { BookFontOption } from "@/lib/fonts/font-catalog";
import styles from "./PageElementEditor.module.css";

type Props = {
  kind: BookPageKind;
  /** Admin-resolved page; placeholders and swatches come from it. */
  base: BookPageSnapshot;
  /** Natural text of each element, shown as the placeholder. */
  natural?: Partial<Record<BookPageElementId, string>>;
  /** Unified registry (built-in + uploaded); drives the font dropdown. */
  fonts?: BookFontOption[];
  value?: BookElementOverrides;
  disabled?: boolean;
  onChange: (next: BookElementOverrides | undefined) => void;
};

function colorInputValue(value: string) {
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    return `#${value.slice(1).split("").map((char) => char + char).join("")}`;
  }
  return "#000000";
}

function compactElement(element: BookElementOverride) {
  const next: BookElementOverride = { ...element };
  for (const key of Object.keys(next) as Array<keyof BookElementOverride>) {
    const item = next[key];
    if (item === undefined || item === "") delete next[key];
  }
  return Object.keys(next).length ? next : undefined;
}

/**
 * "Pick an element, then edit it": the cover and the back cover each get their
 * own dropdown of elements, and every element owns its text, size, font, colour
 * and position. All changes are reported immediately, so the preview next to
 * this panel follows the sliders without a save.
 */
export default function PageElementEditor({
  kind,
  base,
  natural = {},
  fonts = [],
  value,
  disabled,
  onChange,
}: Props) {
  const ids = BOOK_PAGE_ELEMENT_IDS[kind];
  const [active, setActive] = useState<BookPageElementId>(ids[0]);
  const selected = ids.includes(active) ? active : ids[0];
  const resolved = bookPageElements(base);
  const baseElement = resolved[selected];
  const current = value?.[selected] ?? {};
  const limits = bookElementSizeLimits(selected);
  const label = BOOK_PAGE_ELEMENT_LABELS[selected];
  const naturalText = natural[selected]?.trim()
    || (selected === "coverLabel" || selected === "backLabel" ? base.label.text : "")
    || (selected === "backNote" ? base.label.note : "");

  function update(patch: BookElementOverride) {
    const next: BookElementOverrides = { ...value };
    const merged = compactElement({ ...current, ...patch });
    if (merged) next[selected] = merged;
    else delete next[selected];
    onChange(Object.keys(next).length ? next : undefined);
  }

  const color = current.color ?? baseElement.color;
  const fontStack = current.fontId
    ? fonts.find((font) => font.id === current.fontId)?.stack
    : baseElement.fontStack ?? BOOK_FONT_STACKS[baseElement.font];
  const positionX = current.x ?? baseElement.x;
  const positionY = current.y ?? baseElement.y;

  return <div className={styles.editor}>
    <label className={styles.field}>选择文字元素
      <select value={selected} disabled={disabled}
        onChange={(event) => setActive(event.target.value as BookPageElementId)}>
        {ids.map((id) => <option key={id} value={id}>{BOOK_PAGE_ELEMENT_LABELS[id]}</option>)}
      </select>
    </label>
    <p className={styles.hint}>
      正在编辑「{label}」；留空的参数沿用管理后台默认值，改动会立即反映在预览里。
    </p>
    <label className={styles.field}>文字内容
      <input value={current.text ?? ""} disabled={disabled}
        placeholder={naturalText ? `留空使用「${naturalText}」` : "留空使用页面文字"}
        onChange={(event) => update({ text: event.target.value })} />
    </label>
    <div className={styles.grid}>
      <label className={styles.field}>字号（pt）
        <input type="number" min={limits.min} max={limits.max} step={0.5}
          value={current.size ?? ""} disabled={disabled} placeholder={String(baseElement.size)}
          onChange={(event) => {
            const raw = event.target.value.trim();
            if (!raw) { update({ size: undefined }); return; }
            const size = Number(raw);
            if (Number.isFinite(size)) update({ size: Math.min(limits.max, Math.max(limits.min, size)) });
          }} />
      </label>
      <label className={styles.field}>字体
        <select value={current.fontId ?? ""} disabled={disabled}
          onChange={(event) => update({ fontId: event.target.value || undefined })}>
          <option value="">沿用默认（{baseElement.fontId
            ? fonts.find((font) => font.id === baseElement.fontId)?.name ?? "默认"
            : baseElement.font === "serif" ? "衬线" : "无衬线"}）</option>
          {fonts.map((font) =>
            <option key={font.id} value={font.id}>{font.name}（{font.source === "builtin" ? "内置" : "已上传"}）</option>)}
        </select>
      </label>
    </div>
    <div className={styles.fontPreview} style={{ fontFamily: fontStack }} aria-live="polite">
      小满蹲在门口，系好了鞋带。
    </div>
    <div className={styles.field}>颜色
      <div className={styles.colors}>
        {([["paper", "纸色"], ["ink", "墨色"], ["accent", "强调色"]] as const).map(([key, name]) =>
          <button key={key} type="button" className={styles.swatch} disabled={disabled}
            aria-pressed={color === base[key]} title={`${name} ${base[key]}`}
            onClick={() => update({ color: base[key] })}>
            <i style={{ background: base[key] }} aria-hidden="true" />
            <span>{name}</span>
          </button>)}
        <input className={styles.colorInput} type="color" aria-label={`${label}取色`}
          value={colorInputValue(color)} disabled={disabled}
          onChange={(event) => update({ color: event.target.value })} />
        <input className={styles.hex} value={current.color ?? ""} disabled={disabled}
          placeholder={baseElement.color} aria-label={`${label}色值`}
          onChange={(event) => {
            const raw = event.target.value.trim();
            update({ color: isValidBookColor(raw) ? raw : undefined });
          }} />
      </div>
    </div>
    <div className={styles.grid}>
      {([["x", "左右", positionX], ["y", "上下", positionY]] as const).map(([axis, name, position]) =>
        <label key={axis} className={styles.field}>{name} {position.toFixed(1)}%
          <input type="range" min={0} max={100} step={0.5} value={position} disabled={disabled}
            aria-label={`${label}${name}位置`}
            onChange={(event) => update({ [axis]: Number(event.target.value) })} />
        </label>)}
    </div>
    {value?.[selected] && <button type="button" className={styles.reset} disabled={disabled}
      onClick={() => {
        const next: BookElementOverrides = { ...value };
        delete next[selected];
        onChange(Object.keys(next).length ? next : undefined);
      }}>
      恢复「{label}」默认值
    </button>}
  </div>;
}
