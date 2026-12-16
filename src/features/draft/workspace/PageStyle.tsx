"use client";

import { useEffect, useState } from "react";
import {
  BOOK_FONT_STACKS,
  isValidBookColor,
  type BookPageElementId,
  type BookPageSnapshot,
  type BookPageStyleOverrides,
} from "@/lib/book-layout";
import type { BookFontOption } from "@/lib/fonts/font-catalog";
import PageElementEditor from "@/components/book/PageElementEditor";
import { Button, Field } from "@/ui";
import styles from "./Studio.module.css";

type Props = {
  kind: "cover" | "back";
  /** Page tokens resolved from the preset and this draft's page-level overrides. */
  resolved: BookPageSnapshot;
  /** Natural text of each element (page text, book title, label) for placeholders. */
  natural?: Partial<Record<BookPageElementId, string>>;
  /** Unified registry (built-in + uploaded); drives the font dropdown. */
  fonts?: BookFontOption[];
  value?: BookPageStyleOverrides;
  disabled?: boolean;
  onChange: (next: BookPageStyleOverrides | undefined) => void;
};

const COLOR_FIELDS = [
  { key: "paper", label: "纸色" },
  { key: "ink", label: "墨色" },
  { key: "accent", label: "强调色" },
] as const;

function compact(value: BookPageStyleOverrides) {
  const next: BookPageStyleOverrides = { ...value };
  for (const key of Object.keys(next) as Array<keyof BookPageStyleOverrides>) {
    const item = next[key];
    if (item === undefined || item === "" ||
      (typeof item === "object" && !Object.keys(item).length)) {
      delete next[key];
    }
  }
  return Object.keys(next).length ? next : undefined;
}

/**
 * The draft editor for one page. Cover and back cover are separate panels, and
 * inside each one a dropdown picks the element to edit: text, size, font,
 * colour and position are saved per element, and every change immediately
 * reaches the canvas because the panel writes straight into draft state.
 */
export default function PageStyle({
  kind,
  resolved,
  natural = {},
  fonts = [],
  value,
  disabled,
  onChange,
}: Props) {
  const current = value ?? {};
  const name = kind === "cover" ? "封面" : "封底";
  const [colors, setColors] = useState(() => ({
    paper: value?.paper ?? "",
    ink: value?.ink ?? "",
    accent: value?.accent ?? "",
  }));

  useEffect(() => {
    setColors({ paper: current.paper ?? "", ink: current.ink ?? "", accent: current.accent ?? "" });
    // Only re-seed when the saved override changes (reset, reload, undo).
  }, [current.paper, current.ink, current.accent]);

  const update = (patch: Partial<BookPageStyleOverrides>) => onChange(compact({ ...current, ...patch }));

  function commitColor(key: "paper" | "ink" | "accent", raw: string) {
    const trimmed = raw.trim();
    if (trimmed && !isValidBookColor(trimmed)) {
      setColors((previous) => ({ ...previous, [key]: current[key] ?? "" }));
      return;
    }
    update({ [key]: trimmed || undefined });
  }

  return <details className={styles.pageStyle}>
    <summary>{name}文字与样式</summary>
    <p className={styles.pageStyleHint}>
      {name}单独配置：先选择要编辑的元素，再调整文字内容、字号、字体、颜色和位置；留空的参数沿用管理后台默认值。
    </p>
    <PageElementEditor
      kind={kind}
      base={resolved}
      natural={natural}
      fonts={fonts}
      value={current.elements}
      disabled={disabled}
      onChange={(elements) => update({ elements })}
    />
    <details className={styles.pageStyle}>
      <summary>整页配色与字体</summary>
      <div className={styles.pageStyleGrid}>
        {COLOR_FIELDS.map((field) =>
          <Field key={field.key} label={field.label}>
            <input value={colors[field.key]} disabled={disabled} placeholder={resolved[field.key]}
              onChange={(event) => setColors((previous) => ({ ...previous, [field.key]: event.target.value }))}
              onBlur={(event) => commitColor(field.key, event.target.value)} />
          </Field>)}
      </div>
      <Field label="整页字体" hint="元素没有单独选字体时使用；与后台版式共用同一字体注册表">
        <select value={current.fontId ?? ""} disabled={disabled}
          onChange={(event) => update({ fontId: event.target.value || undefined })}>
          <option value="">沿用全局配置（{resolved.fontId
            ? fonts.find((font) => font.id === resolved.fontId)?.name ?? "默认"
            : resolved.font === "serif" ? "衬线" : "无衬线"}）</option>
          {fonts.map((font) =>
            <option key={font.id} value={font.id}>{font.name}（{font.source === "builtin" ? "内置" : "已上传"}）</option>)}
        </select>
      </Field>
      <div className={styles.fontPreviews} aria-label="整页字体预览">
        <span>
          <b>{name}整页字体</b>
          <i style={{ fontFamily: resolved.fontStack ?? BOOK_FONT_STACKS[resolved.font] }}>
            小满蹲在门口，系好了鞋带。
          </i>
        </span>
      </div>
    </details>
    {value && <Button variant="ghost" disabled={disabled} onClick={() => onChange(undefined)}>
      恢复全局{name}配置
    </Button>}
  </details>;
}
