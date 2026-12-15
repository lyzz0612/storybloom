"use client";

import { useEffect, useState } from "react";
import { ArrowClockwise, Plus, X } from "@phosphor-icons/react";
import PageFrame from "@/components/book/PageFrame";
import {
  BOOK_FONT_SIZE_LIMITS,
  BOOK_LAYOUT_PRESET_SEEDS,
  DEFAULT_BOOK_FONT_SIZES,
  DEFAULT_BOOK_LABEL,
  type BookFontSizes,
  type BookLabel,
  type BookLayoutPreset,
  type BookStyleTokens,
  type BookThemeFont,
} from "@/lib/book-layout";
import type { StylePreset } from "@/lib/illustration-style-spines";
import { adminApi } from "./admin-client";
import shared from "./admin.module.css";
import styles from "./styles.module.css";

type Tab = "style" | "layout" | "label";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "style", label: "画风预设" },
  { id: "layout", label: "版式预设" },
  { id: "label", label: "标签" },
];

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
    sizes: form.sizes,
  };
}

export default function AdminStyles() {
  const [tab, setTab] = useState<Tab>("style");
  const [stylePresets, setStylePresets] = useState<StylePreset[]>([]);
  const [layoutPresets, setLayoutPresets] = useState<BookLayoutPreset[]>([]);
  const [label, setLabel] = useState<BookLabel>(DEFAULT_BOOK_LABEL);
  const [labelDraft, setLabelDraft] = useState<BookLabel>(DEFAULT_BOOK_LABEL);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [styleForm, setStyleForm] = useState<StyleForm | null>(null);
  const [layoutForm, setLayoutForm] = useState<LayoutForm | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      adminApi<{ presets: StylePreset[] }>("/api/admin/style-presets", { cache: "no-store" }),
      adminApi<{ presets: BookLayoutPreset[] }>("/api/admin/layout-presets", { cache: "no-store" }),
      adminApi<{ label: BookLabel }>("/api/admin/book-label", { cache: "no-store" }),
    ]).then(([styleData, layoutData, labelData]) => {
      if (!active) return;
      setStylePresets(styleData.presets);
      setLayoutPresets(layoutData.presets);
      setLabel(labelData.label);
      setLabelDraft(labelData.label);
      setLoading(false);
    }, (cause) => {
      if (!active) return;
      setLoading(false);
      setError(message(cause));
    });
    return () => { active = false; };
  }, [attempt]);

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
      const result = await adminApi<{ label: BookLabel }>("/api/admin/book-label", {
        method: "PUT",
        body: JSON.stringify(labelDraft),
      });
      setLabel(result.label);
      setLabelDraft(result.label);
      setNotice("标签已保存，新发布的绘本会使用新标签。");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  const labelDirty = labelDraft.text !== label.text || labelDraft.note !== label.note;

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
    </> : <>
      <p className={shared.muted}>主标签印在封面与封底，也用作视频水印和 PDF 作者；副标签只印在封底。留空即不渲染对应文字。已发布绘本使用发布时的标签，不受这里的修改影响。</p>
      <div className={styles.labelPane}>
        <label className={styles.field}>封面主标签
          <input maxLength={40} value={labelDraft.text} disabled={busy}
            onChange={(event) => setLabelDraft({ ...labelDraft, text: event.target.value })} />
        </label>
        <label className={styles.field}>封底副标签
          <input maxLength={40} value={labelDraft.note} disabled={busy}
            onChange={(event) => setLabelDraft({ ...labelDraft, note: event.target.value })} />
        </label>
        <div className={styles.drawerActions}>
          <button className={shared.button} type="button" disabled={busy || !labelDirty}
            onClick={() => void saveLabel()}>{busy ? "正在保存…" : "保存标签"}</button>
          <button className={shared.ghost} type="button" disabled={busy || !labelDirty}
            onClick={() => setLabelDraft(label)}>放弃修改</button>
        </div>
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
          <label className={styles.field}>字体
            <select value={layoutForm.font} disabled={busy}
              onChange={(event) => setLayoutForm({ ...layoutForm, font: event.target.value as BookThemeFont })}>
              <option value="serif">衬线（楷体栈）</option>
              <option value="sans">无衬线（黑体栈）</option>
            </select>
          </label>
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
