"use client";

import { useEffect, useState } from "react";
import {
  BOOK_FONT_SIZE_LIMITS,
  BOOK_LABEL_MAX_LENGTH,
  isValidBookColor,
  type BookFontSizes,
  type BookPageStyleOverrides,
  type BookStyleTokens,
} from "@/lib/book-layout";
import BookFontFace from "@/components/book/BookFontFace";
import type { BookFontOption } from "@/lib/fonts/font-catalog";
import { Button, Field } from "@/ui";
import styles from "./Studio.module.css";

const SIZE_FIELDS: Array<{ key: keyof BookFontSizes; label: string }> = [
  { key: "coverTitle", label: "封面标题" },
  { key: "coverSummary", label: "封面摘要" },
  { key: "backText", label: "封底正文" },
  { key: "brand", label: "标签" },
  { key: "body", label: "正文" },
];

type Props = {
  kind: "cover" | "back";
  /** Global admin values; empty inputs fall back to these. */
  globalTokens: BookStyleTokens;
  globalLabel: { text: string; note: string };
  /** Unified registry (built-in + uploaded); drives the font dropdown. */
  fonts?: BookFontOption[];
  value?: BookPageStyleOverrides;
  disabled?: boolean;
  onChange: (next: BookPageStyleOverrides | undefined) => void;
};

function compact(value: BookPageStyleOverrides) {
  const next: BookPageStyleOverrides = { ...value };
  for (const key of Object.keys(next) as Array<keyof BookPageStyleOverrides>) {
    const item = next[key];
    if (item === undefined || item === "" || (typeof item === "object" && !Object.keys(item).length)) {
      delete next[key];
    }
  }
  return Object.keys(next).length ? next : undefined;
}

/**
 * Per-draft cover / back-cover text and style. Every control shows the global
 * admin value as its placeholder; leaving it empty means "use the global one",
 * so a draft can never end up with a blank label.
 */
export default function PageStyle({ kind, globalTokens, globalLabel, fonts = [], value, disabled, onChange }: Props) {
  const current = value ?? {};
  const name = kind === "cover" ? "封面" : "封底";
  const [colors, setColors] = useState(() => ({
    paper: value?.paper ?? "",
    ink: value?.ink ?? "",
    accent: value?.accent ?? "",
  }));
  const [sizes, setSizes] = useState<Record<string, string>>(() => Object.fromEntries(
    Object.entries(value?.sizes ?? {}).map(([key, size]) => [key, String(size)]),
  ));

  useEffect(() => {
    setColors({ paper: current.paper ?? "", ink: current.ink ?? "", accent: current.accent ?? "" });
    setSizes(Object.fromEntries(
      Object.entries(current.sizes ?? {}).map(([key, size]) => [key, String(size)]),
    ));
    // Only re-seed when the saved override changes (reset, reload, undo).
  }, [current.paper, current.ink, current.accent, JSON.stringify(current.sizes ?? {})]);

  const update = (patch: Partial<BookPageStyleOverrides>) => onChange(compact({ ...current, ...patch }));

  function commitColor(key: "paper" | "ink" | "accent", raw: string) {
    const trimmed = raw.trim();
    if (trimmed && !isValidBookColor(trimmed)) {
      setColors((previous) => ({ ...previous, [key]: current[key] ?? "" }));
      return;
    }
    update({ [key]: trimmed || undefined });
  }

  function commitSize(key: keyof BookFontSizes, raw: string) {
    const trimmed = raw.trim();
    const limits = BOOK_FONT_SIZE_LIMITS[key];
    const next = { ...(current.sizes ?? {}) };
    if (!trimmed) {
      delete next[key];
    } else {
      const size = Number(trimmed);
      if (!Number.isFinite(size) || size < limits.min || size > limits.max) {
        setSizes((previous) => ({ ...previous, [key]: current.sizes?.[key]?.toString() ?? "" }));
        return;
      }
      next[key] = size;
    }
    update({ sizes: Object.keys(next).length ? next : undefined });
  }

  return <details className={styles.pageStyle}>
    <summary>{name}文字与样式</summary>
    <p className={styles.pageStyleHint}>留空沿用管理后台的全局配置：「{globalLabel.text || "未设置"}」。</p>
    <Field label={`${name}主标签`} hint="印在封面与封底；留空沿用全局">
      <input maxLength={BOOK_LABEL_MAX_LENGTH} value={current.text ?? ""} disabled={disabled}
        placeholder={globalLabel.text || "沿用全局（后台未设置）"}
        onChange={(event) => update({ text: event.target.value })} />
    </Field>
    {kind === "back" && <Field label="封底副标签" hint="只印在封底；留空沿用全局">
      <input maxLength={BOOK_LABEL_MAX_LENGTH} value={current.note ?? ""} disabled={disabled}
        placeholder={globalLabel.note || "沿用全局（后台未设置）"}
        onChange={(event) => update({ note: event.target.value })} />
    </Field>}
    <div className={styles.pageStyleGrid}>
      {(["paper", "ink", "accent"] as const).map((key) =>
        <Field key={key} label={{ paper: "纸色", ink: "墨色", accent: "强调色" }[key]}>
          <input value={colors[key]} disabled={disabled} placeholder={globalTokens[key]}
            onChange={(event) => setColors((previous) => ({ ...previous, [key]: event.target.value }))}
            onBlur={(event) => commitColor(key, event.target.value)} />
        </Field>)}
    </div>
    <Field label="字体" hint="留空沿用全局；列表与后台版式共用同一字体注册表">
      <select value={current.fontId ?? ""} disabled={disabled}
        onChange={(event) => {
          const next = fonts.find((font) => font.id === event.target.value);
          update({ fontId: next?.id });
        }}>
        <option value="">沿用全局（{globalTokens.fontId
          ? fonts.find((font) => font.id === globalTokens.fontId)?.name ?? "默认"
          : globalTokens.font === "serif" ? "衬线" : "无衬线"}）</option>
        {fonts.map((font) =>
          <option key={font.id} value={font.id}>{font.name}（{font.source === "builtin" ? "内置" : "已上传"}）</option>)}
      </select>
    </Field>
    {fonts.length > 0 && <div className={styles.fontPreviews} aria-label="字体预览">
      {fonts.map((font) => {
        const active = font.id === (current.fontId ?? globalTokens.fontId);
        return <span key={font.id} className={active ? styles.fontPreviewActive : undefined}>
          <BookFontFace fontId={font.id} text={`小满的绘本${font.name}`} />
          <b>{font.name}{active ? " · 当前" : ""}</b>
          <i style={{ fontFamily: font.stack }}>小满蹲在门口，系好了鞋带。</i>
        </span>;
      })}
    </div>}
    <div className={styles.pageStyleGrid}>
      {SIZE_FIELDS.map((field) =>
        <Field key={field.key} label={`${field.label}（pt）`}>
          <input type="number" min={BOOK_FONT_SIZE_LIMITS[field.key].min} max={BOOK_FONT_SIZE_LIMITS[field.key].max}
            step={1} value={sizes[field.key] ?? ""} disabled={disabled} placeholder={String(globalTokens.sizes[field.key])}
            onChange={(event) => setSizes((previous) => ({ ...previous, [field.key]: event.target.value }))}
            onBlur={(event) => commitSize(field.key, event.target.value)} />
        </Field>)}
    </div>
    {value && <Button variant="ghost" disabled={disabled} onClick={() => onChange(undefined)}>
      恢复全局{name}配置
    </Button>}
  </details>;
}
