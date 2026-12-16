"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowClockwise, Plus, UploadSimple, X } from "@phosphor-icons/react";
import { notifyBookFontsChanged } from "@/components/book/BookFontFaces";
import PageElementEditor from "@/components/book/PageElementEditor";
import PageFrame from "@/components/book/PageFrame";
import {
  BOOK_FONT_SIZE_LIMITS,
  BOOK_LAYOUT_PRESET_SEEDS,
  DEFAULT_BOOK_FONT_SIZES,
  DEFAULT_BOOK_LABEL,
  bookStyleTokens,
  resolveBookPageSnapshot,
  type BookFontSizes,
  type BookLabel,
  type BookLayoutPreset,
  type BookPageElementDefaults,
  type BookPageSnapshot,
  type BookStyleTokens,
  type BookThemeFont,
} from "@/lib/book-layout";
import {
  BOOK_FONT_FORMAT_LABELS,
  BOOK_FONT_MAX_LICENSE_LENGTH,
  BOOK_FONT_UPLOAD_LIMITS,
  BOOK_FONT_USAGE_LABELS,
  formatCjkCoverage,
  formatFontSize,
  resolvePageFontStacks,
  type BookFontEntry,
  type BookFontOption,
  type FontAuditRecord,
  type FontExportStatus,
} from "@/lib/fonts/font-catalog";
import type { StylePreset } from "@/lib/illustration-style-spines";
import { adminApi, formatDate } from "./admin-client";
import shared from "./admin.module.css";
import styles from "./styles.module.css";

type Tab = "style" | "layout" | "font" | "label";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "style", label: "画风预设" },
  { id: "layout", label: "版式预设" },
  { id: "font", label: "字体" },
  { id: "label", label: "标签" },
];

type FontPayload = {
  fonts: BookFontEntry[];
  audit: FontAuditRecord[];
  export: FontExportStatus;
};

const SIZE_FIELDS: Array<{ key: keyof BookFontSizes; label: string }> = [
  { key: "body", label: "正文" },
  { key: "coverTitle", label: "封面标题" },
  { key: "coverSummary", label: "封面摘要" },
  { key: "backText", label: "封底正文" },
  { key: "brand", label: "标签" },
];

type StyleForm = {
  id?: string;
  name: string;
  spine: string;
  styleLock: string;
  palette: string;
  isBuiltin?: boolean;
  isDefault?: boolean;
};

type LayoutForm = {
  id?: string;
  name: string;
  paper: string;
  ink: string;
  accent: string;
  font: BookThemeFont;
  /** Optional registry font; absent keeps the legacy serif/sans stack. */
  fontId?: string;
  fontStack?: string;
  sizes: BookFontSizes;
  isBuiltin?: boolean;
  isDefault?: boolean;
};

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : "操作失败，请稍后再试。";
}

function emptyStyle(): StyleForm {
  return { name: "", spine: "", styleLock: "", palette: "" };
}

function emptyLayout(): LayoutForm {
  const seed = BOOK_LAYOUT_PRESET_SEEDS[0];
  return {
    name: "",
    paper: seed.paper,
    ink: seed.ink,
    accent: seed.accent,
    font: seed.font,
    sizes: { ...DEFAULT_BOOK_FONT_SIZES },
  };
}

function colorInputValue(value: string) {
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    return `#${value.slice(1).split("").map((char) => char + char).join("")}`;
  }
  return "#000000";
}

function presetTokens(form: LayoutForm): BookStyleTokens {
  return {
    paper: form.paper,
    ink: form.ink,
    accent: form.accent,
    font: form.font,
    ...(form.fontId ? { fontId: form.fontId } : {}),
    ...(form.fontStack ? { fontStack: form.fontStack } : {}),
    sizes: form.sizes,
  };
}

export default function AdminStyles() {
  const [tab, setTab] = useState<Tab>("style");
  const [stylePresets, setStylePresets] = useState<StylePreset[]>([]);
  const [layoutPresets, setLayoutPresets] = useState<BookLayoutPreset[]>([]);
  const [label, setLabel] = useState<BookLabel>(DEFAULT_BOOK_LABEL);
  const [labelDraft, setLabelDraft] = useState<BookLabel>(DEFAULT_BOOK_LABEL);
  // Per-element defaults: the same structure the draft editor uses, so a draft
  // that overrides nothing falls back to exactly these values.
  const [elements, setElements] = useState<BookPageElementDefaults>({ cover: {}, back: {} });
  const [elementsDraft, setElementsDraft] = useState<BookPageElementDefaults>({ cover: {}, back: {} });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [styleForm, setStyleForm] = useState<StyleForm | null>(null);
  const [layoutForm, setLayoutForm] = useState<LayoutForm | null>(null);
  const [fonts, setFonts] = useState<BookFontEntry[]>([]);
  const [fontAudit, setFontAudit] = useState<FontAuditRecord[]>([]);
  const [fontExport, setFontExport] = useState<FontExportStatus>();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      adminApi<{ presets: StylePreset[] }>("/api/admin/style-presets", { cache: "no-store" }),
      adminApi<{ presets: BookLayoutPreset[] }>("/api/admin/layout-presets", { cache: "no-store" }),
      adminApi<{ label: BookLabel; elements: BookPageElementDefaults }>("/api/admin/book-label", { cache: "no-store" }),
      adminApi<FontPayload>("/api/admin/fonts", { cache: "no-store" }),
    ]).then(([styleData, layoutData, labelData, fontData]) => {
      if (!active) return;
      setStylePresets(styleData.presets);
      setLayoutPresets(layoutData.presets);
      setLabel(labelData.label);
      setLabelDraft(labelData.label);
      setElements(labelData.elements);
      setElementsDraft(labelData.elements);
      setFonts(fontData.fonts);
      setFontAudit(fontData.audit);
      setFontExport(fontData.export);
      setLoading(false);
    }, (cause) => {
      if (!active) return;
      setLoading(false);
      setError(message(cause));
    });
    return () => { active = false; };
  }, [attempt]);

  function applyFontPayload(payload: FontPayload) {
    setFonts(payload.fonts);
    setFontAudit(payload.audit);
    setFontExport(payload.export);
    // Refresh the root layout's @font-face list so a fresh upload previews here
    // without a page reload.
    notifyBookFontsChanged();
  }

  const fontOptions: BookFontOption[] = fonts
    .filter((font) => font.enabled)
    .map((font) => ({
      id: font.id, name: font.name, family: font.family, format: font.format, usage: font.usage,
      kind: font.kind, source: font.source, glyphCount: font.glyphCount, cjkCoverage: font.cjkCoverage,
      sizeBytes: font.sizeBytes, stack: font.stack, webFamily: font.webFamily, fileUrl: font.fileUrl,
    }));

  function selectTab(next: Tab) {
    if (busy) return;
    setTab(next);
    setNotice("");
    setError("");
  }

  async function saveStyle() {
    if (!styleForm || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = {
        ...(styleForm.id ? { id: styleForm.id } : {}),
        name: styleForm.name,
        spine: styleForm.spine,
        styleLock: styleForm.styleLock,
        palette: styleForm.palette,
      };
      const result = await adminApi<{ presets: StylePreset[] }>(
        "/api/admin/style-presets",
        { method: styleForm.id ? "PUT" : "POST", body: JSON.stringify(body) },
      );
      setStylePresets(result.presets);
      setStyleForm(null);
      setNotice("画风预设已保存，下一次生成立即使用新内容。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function resetStyle() {
    if (!styleForm?.id || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<{ presets: StylePreset[] }>("/api/admin/style-presets", {
        method: "PUT",
        body: JSON.stringify({ id: styleForm.id, reset: true }),
      });
      setStylePresets(result.presets);
      const restored = result.presets.find((preset) => preset.id === styleForm.id);
      if (restored) setStyleForm({ ...restored });
      setNotice("已恢复内置默认内容。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function removeStyle(preset: StylePreset) {
    if (busy || !window.confirm(`删除画风预设「${preset.name}」？引用它的草稿会回落到默认画风。`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<{ presets: StylePreset[] }>(
        `/api/admin/style-presets?id=${encodeURIComponent(preset.id)}`,
        { method: "DELETE" },
      );
      setStylePresets(result.presets);
      setNotice("画风预设已删除。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveLayout() {
    if (!layoutForm || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = {
        ...(layoutForm.id ? { id: layoutForm.id } : {}),
        name: layoutForm.name,
        paper: layoutForm.paper,
        ink: layoutForm.ink,
        accent: layoutForm.accent,
        font: layoutForm.font,
        fontId: layoutForm.fontId ?? "",
        sizes: layoutForm.sizes,
      };
      const result = await adminApi<{ presets: BookLayoutPreset[] }>(
        "/api/admin/layout-presets",
        { method: layoutForm.id ? "PUT" : "POST", body: JSON.stringify(body) },
      );
      setLayoutPresets(result.presets);
      setLayoutForm(null);
      setNotice("版式预设已保存，引用它的草稿会使用新样式。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function resetLayout() {
    if (!layoutForm?.id || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<{ presets: BookLayoutPreset[] }>("/api/admin/layout-presets", {
        method: "PUT",
        body: JSON.stringify({ id: layoutForm.id, reset: true }),
      });
      setLayoutPresets(result.presets);
      const restored = result.presets.find((preset) => preset.id === layoutForm.id);
      if (restored) setLayoutForm({ ...restored, sizes: { ...restored.sizes } });
      setNotice("已恢复内置默认内容。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function removeLayout(preset: BookLayoutPreset) {
    if (busy || !window.confirm(`删除版式预设「${preset.name}」？引用它的草稿会回落到默认版式。`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<{ presets: BookLayoutPreset[] }>(
        `/api/admin/layout-presets?id=${encodeURIComponent(preset.id)}`,
        { method: "DELETE" },
      );
      setLayoutPresets(result.presets);
      setNotice("版式预设已删除。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveLabel() {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<{ label: BookLabel; elements: BookPageElementDefaults }>(
        "/api/admin/book-label",
        { method: "PUT", body: JSON.stringify({ ...labelDraft, elements: elementsDraft }) },
      );
      setLabel(result.label);
      setLabelDraft(result.label);
      setElements(result.elements);
      setElementsDraft(result.elements);
      setNotice("标签与封面文字样式已保存，草稿未覆盖的部分会立即使用新值。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  /** Key-order independent comparison so a reload does not look dirty. */
  function signature(value: unknown) {
    return JSON.stringify(value, (_key, item: unknown) => (
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
        : item
    ));
  }

  const labelDirty = labelDraft.text !== label.text || labelDraft.note !== label.note
    || signature(elementsDraft) !== signature(elements);

  // Live preview: the default layout preset is the page these defaults apply to.
  const previewTokens = bookStyleTokens(
    layoutPresets.find((preset) => preset.isDefault) ?? layoutPresets[0] ?? BOOK_LAYOUT_PRESET_SEEDS[0],
  );
  const previewBase: BookPageSnapshot = { ...previewTokens, label: labelDraft };
  const coverPreview = resolvePageFontStacks(
    resolveBookPageSnapshot(previewBase, undefined, elementsDraft.cover), fontOptions,
  );
  const backPreview = resolvePageFontStacks(
    resolveBookPageSnapshot(previewBase, undefined, elementsDraft.back), fontOptions,
  );

  async function uploadFont(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size) {
      setError("请选择要上传的 TTF、OTF 或 WOFF2 字体文件。");
      return;
    }
    if (data.get("license") !== "on") {
      setError("请先勾选「已获得自托管与商用授权」。");
      return;
    }
    const usage = data.get("usage") === "title" ? "title" : "body";
    setBusy(true); setError(""); setNotice("");
    try {
      const params = new URLSearchParams({
        usage,
        kind: String(data.get("kind") || ""),
        name: String(data.get("name") || ""),
        licenseConfirmed: "1",
        licenseText: String(data.get("licenseText") || ""),
        fileName: file.name,
      });
      // The file goes up as the raw request body: the route streams it to disk
      // and cuts the transfer off when it exceeds the class limit.
      const result = await adminApi<FontPayload>(`/api/admin/fonts?${params.toString()}`, {
        method: "POST",
        body: file,
        headers: { "Content-Type": "application/octet-stream" },
      });
      applyFontPayload(result);
      form.reset();
      setNotice("字体已安装：网页阅读立即可用；PDF/封面成图是否可用见下方提示。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleFont(font: BookFontEntry) {
    if (busy || font.source === "builtin") return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<FontPayload>("/api/admin/fonts", {
        method: "PUT",
        body: JSON.stringify({ id: font.id, enabled: !font.enabled }),
      });
      applyFontPayload(result);
      setNotice(font.enabled ? "字体已停用，引用它的已发布绘本会回落默认字体。" : "字体已启用。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function removeFont(font: BookFontEntry) {
    if (busy || font.source === "builtin") return;
    if (!window.confirm(`删除字体「${font.name}」？引用它的已发布绘本会回落默认字体。`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await adminApi<FontPayload>(`/api/admin/fonts?id=${encodeURIComponent(font.id)}`, {
        method: "DELETE",
      });
      applyFontPayload(result);
      setNotice("字体已删除。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  function styleRow(preset: StylePreset) {
    return <div className={styles.row} key={preset.id}>
      <div className={styles.rowMain}>
        <div className={styles.rowTitle}>
          <strong>{preset.name}</strong>
          {preset.isBuiltin && <span className={styles.chip}>内置</span>}
          {preset.isDefault && <span className={styles.chipDefault}>默认</span>}
        </div>
        <p className={styles.rowMeta}>{preset.spine}</p>
      </div>
      <div className={styles.rowActions}>
        <button className={shared.ghost} type="button" disabled={busy}
          onClick={() => setStyleForm({ ...preset })}>编辑</button>
        <button className={shared.danger} type="button" disabled={busy || preset.isDefault}
          title={preset.isDefault ? "默认预设不能删除" : undefined}
          onClick={() => void removeStyle(preset)}>删除</button>
      </div>
    </div>;
  }

  function layoutRow(preset: BookLayoutPreset) {
    return <div className={styles.row} key={preset.id}>
      <div className={styles.rowMain}>
        <div className={styles.rowTitle}>
          <strong>{preset.name}</strong>
          {preset.isBuiltin && <span className={styles.chip}>内置</span>}
          {preset.isDefault && <span className={styles.chipDefault}>默认</span>}
        </div>
        <div className={styles.rowMetaRow}>
          <span className={styles.swatches} aria-hidden="true">
            {[preset.paper, preset.ink, preset.accent].map((color, index) =>
              <span className={styles.swatch} key={index} style={{ background: color }} />)}
          </span>
          <span>{preset.font === "serif" ? "衬线字体" : "无衬线字体"} · 正文 {preset.sizes.body}pt · 标题 {preset.sizes.coverTitle}pt</span>
        </div>
      </div>
      <div className={styles.rowActions}>
        <button className={shared.ghost} type="button" disabled={busy}
          onClick={() => setLayoutForm({ ...preset, sizes: { ...preset.sizes } })}>编辑</button>
        <button className={shared.danger} type="button" disabled={busy || preset.isDefault}
          title={preset.isDefault ? "默认预设不能删除" : undefined}
          onClick={() => void removeLayout(preset)}>删除</button>
      </div>
    </div>;
  }

  function fontRow(font: BookFontEntry) {
    return <div className={styles.row} key={font.id}>
      <div className={styles.rowMain}>
        <div className={styles.rowTitle}>
          <strong>{font.name}</strong>
          <span className={styles.chip}>{font.source === "builtin" ? "内置" : "已上传"}</span>
          <span className={styles.chip}>{BOOK_FONT_USAGE_LABELS[font.usage]}</span>
          {!font.enabled && <span className={styles.chipDefault}>已停用</span>}
          <span className={styles.chip}>{font.pdfReady ? "PDF 可用" : "PDF 待重启"}</span>
        </div>
        <p className={styles.rowMeta}>
          {font.family} · {BOOK_FONT_FORMAT_LABELS[font.format]} · {font.glyphCount} 字形 · 常用字覆盖 {formatCjkCoverage(font.cjkCoverage)} · {formatFontSize(font.sizeBytes)}
          {font.sha256 ? ` · SHA256 ${font.sha256.slice(0, 12)}…` : ""}
        </p>
        <div className={styles.fontPreviews}>
          <b>预览</b>
          <i style={{ fontFamily: font.stack }}>小满蹲在门口，系好了鞋带。</i>
        </div>
        {font.source === "upload" && <p className={styles.rowMeta}>
          授权确认：{font.licenseConfirmedBy || "admin"}
          {font.licenseConfirmedAt ? ` · ${formatDate(font.licenseConfirmedAt)}` : ""}
          {font.hasLicenseFile ? " · 已保存 LICENSE" : ""}
        </p>}
      </div>
      <div className={styles.rowActions}>
        {font.source === "upload" ? <>
          <button className={shared.ghost} type="button" disabled={busy}
            onClick={() => void toggleFont(font)}>{font.enabled ? "停用" : "启用"}</button>
          <button className={shared.danger} type="button" disabled={busy}
            onClick={() => void removeFont(font)}>删除</button>
        </> : <span className={styles.chip}>随镜像提供</span>}
      </div>
    </div>;
  }

  return <section className={shared.card}>
    <div className={styles.toolbar}>
      <div className={styles.tabs} role="tablist" aria-label="样式设置">
        {TABS.map((item) =>
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id}
            className={`${styles.tab} ${tab === item.id ? styles.tabActive : ""}`}
            onClick={() => selectTab(item.id)}>{item.label}</button>)}
      </div>
      <button className={shared.ghost} type="button" disabled={loading} onClick={() => setAttempt((value) => value + 1)}>
        <ArrowClockwise size={16} aria-hidden />刷新
      </button>
    </div>
    {notice && <p className={shared.success} role="status">{notice}</p>}
    {error && <p className={shared.error} role="alert">{error}</p>}
    {loading ? <p role="status">正在读取…</p> : tab === "style" ? <>
      <div className={styles.toolbar}>
        <p className={shared.muted}>画风预设决定草稿插画的提示词；保存后下一次生成立即生效，引用它的草稿随之变化。已发布绘本的插画不受影响。</p>
        <button className={shared.button} type="button" disabled={busy} onClick={() => setStyleForm(emptyStyle())}>
          <Plus size={16} aria-hidden />新增预设
        </button>
      </div>
      <div className={styles.list}>{stylePresets.map(styleRow)}</div>
    </> : tab === "layout" ? <>
      <div className={styles.toolbar}>
        <p className={shared.muted}>版式预设决定页面颜色、字体与五项字号；保存后引用它的草稿立即使用新样式。已发布绘本保存发布时的样式快照，不受影响。</p>
        <button className={shared.button} type="button" disabled={busy} onClick={() => setLayoutForm(emptyLayout())}>
          <Plus size={16} aria-hidden />新增预设
        </button>
      </div>
      <div className={styles.list}>{layoutPresets.map(layoutRow)}</div>
    </> : tab === "font" ? <>
      {fontExport && (!fontExport.configured || fontExport.pendingPdfFonts.length > 0) && <p className={styles.fontNotice} role="status">
        上传的字体在网页阅读中立即生效；PDF 导出与封面成图由容器内的 fontconfig 解析，需要重启容器后才会使用新字体。
        {fontExport.pendingPdfFonts.length > 0 && ` 待生效：${fontExport.pendingPdfFonts.map((font) => font.name).join("、")}。`}
        {!fontExport.configured && " 当前进程未加载数据目录下的 fonts.conf。"}
        等待期间导出会自动回落默认字体，不会报错。
      </p>}
      <p className={shared.muted}>
        上传字体仅管理员可操作。按文件头判断 TTF/OTF/WOFF2（不看扩展名），正文类上限 {formatFontSize(BOOK_FONT_UPLOAD_LIMITS.body)}、标题类 {formatFontSize(BOOK_FONT_UPLOAD_LIMITS.title)}；
        解析失败会直接拒绝。文件写入数据目录 fonts/&lt;id&gt;/，同名安装会整体切换。
      </p>
      <form className={styles.fontForm} onSubmit={(event) => void uploadFont(event)}>
        <div className={styles.fontFormRow}>
          <label className={styles.field}>字体文件（TTF / OTF / WOFF2）
            <input type="file" name="file" accept=".ttf,.otf,.woff2,font/ttf,font/otf,font/woff2" disabled={busy} />
          </label>
          <label className={styles.field}>用途
            <select name="usage" defaultValue="body" disabled={busy}>
              <option value="body">正文类（≤ {formatFontSize(BOOK_FONT_UPLOAD_LIMITS.body)}）</option>
              <option value="title">标题类（≤ {formatFontSize(BOOK_FONT_UPLOAD_LIMITS.title)}）</option>
            </select>
          </label>
          <label className={styles.field}>缺失时兜底
            <select name="kind" defaultValue="" disabled={busy}>
              <option value="">自动</option>
              <option value="serif">衬线</option>
              <option value="sans">无衬线</option>
            </select>
          </label>
          <label className={styles.field}>显示名称（选填）
            <input name="name" maxLength={40} disabled={busy} placeholder="默认使用字体族名称" />
          </label>
        </div>
        <label className={styles.field}>授权说明（选填，写入字体目录的 LICENSE）
          <textarea name="licenseText" rows={2} className={styles.textarea} maxLength={BOOK_FONT_MAX_LICENSE_LENGTH}
            disabled={busy} placeholder="例如：OFL-1.1，来源 https://…" />
        </label>
        <label className={styles.fontCheck}>
          <input type="checkbox" name="license" disabled={busy} />
          已获得该字体的自托管与商用授权，并同意把账号与时间写入审计
        </label>
        <div className={styles.drawerActions}>
          <button className={shared.button} type="submit" disabled={busy}>
            <UploadSimple size={16} aria-hidden />{busy ? "正在上传…" : "上传并安装"}
          </button>
        </div>
      </form>
      <div className={styles.list}>{fonts.map(fontRow)}</div>
      {fontAudit.length > 0 && <details>
        <summary>授权与操作审计</summary>
        <ul className={styles.fontAudit}>
          {fontAudit.map((item) =>
            <li key={item.id}>{formatDate(item.createdAt)} · {item.actor} · {item.action} · {item.detail}</li>)}
        </ul>
      </details>}
    </> : <>
      <p className={shared.muted}>
        封面与封底分开配置：先选择文字元素，再设置文字内容、字号、字体、颜色与上下左右位置，改动会立即反映在预览里。
        草稿没有单独覆盖的参数沿用这里的默认值；已发布绘本使用发布时的快照，不受影响。
      </p>
      <div className={styles.labelPane}>
        <label className={styles.field}>封面主标签（同时用于视频水印与 PDF 作者）
          <input maxLength={40} value={labelDraft.text} disabled={busy}
            onChange={(event) => setLabelDraft({ ...labelDraft, text: event.target.value })} />
        </label>
        <label className={styles.field}>封底副标签
          <input maxLength={40} value={labelDraft.note} disabled={busy}
            onChange={(event) => setLabelDraft({ ...labelDraft, note: event.target.value })} />
        </label>
      </div>
      <div className={styles.elementBlocks}>
        <section className={styles.elementBlock}>
          <h3>封面文字</h3>
          <PageElementEditor kind="cover" base={previewBase} fonts={fontOptions}
            natural={{ coverTitle: "封面标题", coverSummary: "故事简介", coverLabel: labelDraft.text }}
            value={elementsDraft.cover} disabled={busy}
            onChange={(cover) => setElementsDraft((current) => ({ ...current, cover: cover ?? {} }))} />
        </section>
        <section className={styles.elementBlock}>
          <h3>封底文字</h3>
          <PageElementEditor kind="back" base={previewBase} fonts={fontOptions}
            natural={{ backText: "封底正文", backLabel: labelDraft.text, backNote: labelDraft.note }}
            value={elementsDraft.back} disabled={busy}
            onChange={(back) => setElementsDraft((current) => ({ ...current, back: back ?? {} }))} />
        </section>
      </div>
      <div className={styles.previewGrid} aria-label="封面与封底预览">
        <PageFrame variant="cover" tokens={coverPreview} elements={coverPreview.elements}
          label={labelDraft} title="封面标题" summary="一段故事简介" />
        <PageFrame variant="back" tokens={backPreview} elements={backPreview.elements}
          label={labelDraft} text="故事在这里安静地收尾。" />
      </div>
      <div className={styles.drawerActions}>
        <button className={shared.button} type="button" disabled={busy || !labelDirty}
          onClick={() => void saveLabel()}>{busy ? "正在保存…" : "保存标签与文字样式"}</button>
        <button className={shared.ghost} type="button" disabled={busy || !labelDirty}
          onClick={() => { setLabelDraft(label); setElementsDraft(elements); }}>放弃修改</button>
      </div>
    </>}

    {styleForm && <div className={styles.backdrop}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setStyleForm(null); }}>
      <aside className={styles.drawer} role="dialog" aria-modal="true"
        aria-label={styleForm.id ? "编辑画风预设" : "新增画风预设"}>
        <div className={styles.drawerHead}>
          <h2>{styleForm.id ? "编辑画风预设" : "新增画风预设"}</h2>
          <button className={shared.ghost} type="button" aria-label="关闭" disabled={busy}
            onClick={() => setStyleForm(null)}><X size={16} aria-hidden /></button>
        </div>
        <div className={styles.drawerBody}>
          <label className={styles.field}>名称
            <input maxLength={40} value={styleForm.name} disabled={busy}
              onChange={(event) => setStyleForm({ ...styleForm, name: event.target.value })} />
          </label>
          <label className={styles.field}>画风提示词（spine）
            <textarea rows={4} className={styles.textarea} value={styleForm.spine} disabled={busy}
              onChange={(event) => setStyleForm({ ...styleForm, spine: event.target.value })} />
          </label>
          <label className={styles.field}>造型锁定提示词
            <textarea rows={4} className={styles.textarea} value={styleForm.styleLock} disabled={busy}
              onChange={(event) => setStyleForm({ ...styleForm, styleLock: event.target.value })} />
          </label>
          <label className={styles.field}>调色锁定提示词
            <textarea rows={3} className={styles.textarea} value={styleForm.palette} disabled={busy}
              onChange={(event) => setStyleForm({ ...styleForm, palette: event.target.value })} />
          </label>
          <div className={styles.drawerActions}>
            <button className={shared.button} type="button" disabled={busy}
              onClick={() => void saveStyle()}>{busy ? "正在保存…" : "保存预设"}</button>
            <button className={shared.ghost} type="button" disabled={busy}
              onClick={() => setStyleForm(null)}>取消</button>
            {styleForm.isBuiltin && styleForm.id && <button className={shared.ghost} type="button" disabled={busy}
              onClick={() => void resetStyle()}>恢复内置默认</button>}
          </div>
        </div>
      </aside>
    </div>}

    {layoutForm && <div className={styles.backdrop}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setLayoutForm(null); }}>
      <aside className={styles.drawer} role="dialog" aria-modal="true"
        aria-label={layoutForm.id ? "编辑版式预设" : "新增版式预设"}>
        <div className={styles.drawerHead}>
          <h2>{layoutForm.id ? "编辑版式预设" : "新增版式预设"}</h2>
          <button className={shared.ghost} type="button" aria-label="关闭" disabled={busy}
            onClick={() => setLayoutForm(null)}><X size={16} aria-hidden /></button>
        </div>
        <div className={styles.drawerBody}>
          <label className={styles.field}>名称
            <input maxLength={40} value={layoutForm.name} disabled={busy}
              onChange={(event) => setLayoutForm({ ...layoutForm, name: event.target.value })} />
          </label>
          <div className={styles.colorGrid}>
            {([["paper", "纸色"], ["ink", "墨色"], ["accent", "强调色"]] as const).map(([key, labelName]) =>
              <label className={styles.field} key={key}>{labelName}
                <div className={styles.colorRow}>
                  <input className={styles.colorInput} type="color" aria-label={`${labelName}取色`}
                    value={colorInputValue(layoutForm[key])} disabled={busy}
                    onChange={(event) => setLayoutForm({ ...layoutForm, [key]: event.target.value })} />
                  <input value={layoutForm[key]} disabled={busy}
                    onChange={(event) => setLayoutForm({ ...layoutForm, [key]: event.target.value })} />
                </div>
              </label>)}
          </div>
          <label className={styles.field}>字体（与草稿封面/封底共用字体注册表）
            <select value={layoutForm.fontId ?? ""} disabled={busy}
              onChange={(event) => {
                const next = fonts.find((font) => font.id === event.target.value);
                setLayoutForm({
                  ...layoutForm,
                  fontId: next?.id,
                  fontStack: next?.stack,
                  // Keep the legacy literal aligned so the Flutter reader and old
                  // snapshots keep a sane serif/sans fallback.
                  font: next?.kind ?? layoutForm.font,
                });
              }}>
              <option value="">默认（{layoutForm.font === "serif" ? "衬线栈" : "无衬线栈"}）</option>
              {fontOptions.map((font) =>
                <option key={font.id} value={font.id}>{font.name}（{font.source === "builtin" ? "内置" : "已上传"}）</option>)}
            </select>
          </label>
          {layoutForm.fontId && <div className={styles.fontPreviews}>
            <b>所选字体预览：{fonts.find((font) => font.id === layoutForm.fontId)?.name ?? "未知字体"}</b>
            <i style={{ fontFamily: presetTokens(layoutForm).fontStack }}>小满蹲在门口，系好了鞋带。</i>
          </div>}
          <div className={styles.sizeGrid}>
            {SIZE_FIELDS.map((field) =>
              <label className={styles.field} key={field.key}>{field.label}（pt）
                <input type="number" min={BOOK_FONT_SIZE_LIMITS[field.key].min}
                  max={BOOK_FONT_SIZE_LIMITS[field.key].max} step={1}
                  value={layoutForm.sizes[field.key]} disabled={busy}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setLayoutForm({
                      ...layoutForm,
                      sizes: { ...layoutForm.sizes, [field.key]: Number.isFinite(value) ? value : 0 },
                    });
                  }} />
              </label>)}
          </div>
          <div className={styles.previewGrid} aria-label="版式预览">
            <PageFrame variant="cover" tokens={presetTokens(layoutForm)} label={label}
              title="封面标题" summary="一段故事简介" />
            <PageFrame variant="inner" tokens={presetTokens(layoutForm)} label={label}
              text="小满蹲在门口，系好了鞋带。" />
            <PageFrame variant="back" tokens={presetTokens(layoutForm)} label={label}
              text="故事在这里安静地收尾。" />
          </div>
          <div className={styles.drawerActions}>
            <button className={shared.button} type="button" disabled={busy}
              onClick={() => void saveLayout()}>{busy ? "正在保存…" : "保存预设"}</button>
            <button className={shared.ghost} type="button" disabled={busy}
              onClick={() => setLayoutForm(null)}>取消</button>
            {layoutForm.isBuiltin && layoutForm.id && <button className={shared.ghost} type="button" disabled={busy}
              onClick={() => void resetLayout()}>恢复内置默认</button>}
          </div>
        </div>
      </aside>
    </div>}
  </section>;
}
