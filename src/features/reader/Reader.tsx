"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowCounterClockwise, CloudArrowUp, DownloadSimple, Globe, PencilSimple, SpeakerHigh, Stop } from "@phosphor-icons/react";
import PageFrame from "@/components/book/PageFrame";
import BookFontFace from "@/components/book/BookFontFace";
import { bookPageSnapshot } from "@/lib/book-layout";
import { books, bookCategories, drafts } from "@/lib/client-content";
import type { BookCategorySummary, PublishedBook } from "@/lib/books/book-model";
import { Button, EmptyState, IconButton, PageHeader, Segmented, Toast } from "@/ui";
import AdaptivePanel from "@/shell/AdaptivePanel";
import { loadPositions, rememberPage } from "./progress";
import styles from "./Reader.module.css";

const StoryVideoPanel = dynamic(() => import("@/components/video/StoryVideoPanel"), {
  ssr: false, loading: () => <p role="status">正在加载视频工具…</p>,
});

export default function Reader({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const [initial, setInitial] = useState<{ book: PublishedBook; page: number; unavailable: boolean }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    Promise.all([books.get(id), loadPositions().catch(() => null)]).then(([book, positions]) => {
      if (!active) return;
      const page = positions?.find(item => item.bookId === id)?.page ?? 0;
      setInitial({ book, page: book.pages[page] ? page : 0, unavailable: !positions });
    }, cause => { if (active) setError(cause instanceof Error ? cause.message : "绘本读取失败。"); });
    return () => { active = false; };
  }, [id, attempt]);

  if (error) return <EmptyState title="无法打开绘本" description={error} action={<Button onClick={() => setAttempt(n => n + 1)}>重试</Button>} />;
  if (initial?.book.id !== id) return <p role="status">正在打开绘本…</p>;
  return <Book key={id} book={initial.book} start={initial.page} unavailable={initial.unavailable} />;
}

function Book({ book, start, unavailable }: { book: PublishedBook; start: number; unavailable: boolean }) {
  const router = useRouter();
  // Reading skips the print-only blank pages; PDF export keeps them.
  const pages = [...book.pages].sort((a, b) => a.page - b.page);
  const startIndex = pages[start] ? start : 0;
  const [index, setIndex] = useState(startIndex);
  const [saveError, setSaveError] = useState(unavailable ? "暂时无法读取上次进度，从封面开始阅读。" : "");
  const [speaking, setSpeaking] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishNotice, setPublishNotice] = useState<{ tone: "success" | "error"; text: string }>();
  const [isPublic, setIsPublic] = useState(book.isPublic);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [visibilityConfirm, setVisibilityConfirm] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLayout, setExportLayout] = useState<"single" | "booklet">("single");
  // Most home printers flip the sheet on the short edge; the dialog offers the
  // other variant for the printers that do not.
  const [exportDuplex, setExportDuplex] = useState<"short" | "long">("short");
  const pdfHref = (layout: "single" | "booklet", duplex: "short" | "long") =>
    layout === "single"
      ? `/api/books/${book.id}/pdf`
      : `/api/books/${book.id}/pdf?layout=booklet&duplex=${duplex}`;
  const [visibilityNotice, setVisibilityNotice] = useState<{ tone: "success" | "error"; text: string }>();
  const [missingImage, setMissingImage] = useState("");
  const [videoOpen, setVideoOpen] = useState(false);
  const [categories, setCategories] = useState<BookCategorySummary[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(book.categoryId);
  const [savingCategory, setSavingCategory] = useState(false);
  const [categoryNotice, setCategoryNotice] = useState<{ tone: "success" | "error"; text: string }>();
  const skipRestore = useRef(unavailable);
  const touch = useRef<{ x: number; y: number }>();
  const last = pages.length - 1;
  const entry = pages[index];
  const currentImage = entry.imageUrl;
  const imageUrl = currentImage && currentImage !== missingImage ? currentImage : undefined;
  const caption = entry.kind === "cover" ? "封面"
    : entry.kind === "back" ? "封底 · 已读完"
      : `第 ${entry.page} 页`;
  // The cover and back cover carry their own frozen style; inner pages use the book style.
  const pageSnapshot = entry.kind === "inner" ? book.layoutStyle : bookPageSnapshot(book.layoutStyle, entry.kind);
  const narration = entry.text.trim() || (entry.kind === "cover" ? book.title : "");
  // Progress stays page-index based (cover=0, inner pages, back).
  const contentPage = index;

  useEffect(() => {
    // A failed restore must never replace a saved position with the cover.
    if (skipRestore.current && index === startIndex) return;
    skipRestore.current = false;
    let active = true;
    rememberPage(book.id, contentPage).then(() => { if (active) setSaveError(""); }, () => {
      if (active) setSaveError("阅读进度保存失败，可继续翻页。");
    });
    return () => { active = false; };
  }, [index, book.id, startIndex, contentPage]);

  useEffect(() => {
    function turn(event: KeyboardEvent) {
      if (confirm || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setIndex(i => event.key === "ArrowLeft" ? Math.max(0, i - 1) : Math.min(last, i + 1));
      }
    }
    window.addEventListener("keydown", turn);
    return () => window.removeEventListener("keydown", turn);
  }, [confirm, last]);

  useEffect(() => {
    if (!speaking) return;
    if (!narration) { setSpeaking(false); setLoadingAudio(false); return; }
    const controller = new AbortController();
    const audio = new Audio();
    setLoadingAudio(true);
    async function play() {
      try {
        const response = await fetch("/api/audio", {
          method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: narration, format: "mp3", mode: "zh" }),
        });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !result.audioUrl) throw new Error(result.error || "朗读音频生成失败。");
        audio.src = result.audioUrl;
        audio.onended = () => setSpeaking(false);
        await audio.play();
      } catch (cause) {
        if (!controller.signal.aborted) {
          setSpeaking(false);
          setAudioError(cause instanceof Error ? cause.message : "播放失败，请重新开启朗读。");
        }
      } finally {
        if (!controller.signal.aborted) setLoadingAudio(false);
      }
    }
    void play();
    return () => { controller.abort(); audio.onended = null; audio.pause(); audio.removeAttribute("src"); audio.load(); };
  }, [index, speaking, narration]);

  useEffect(() => {
    let active = true;
    bookCategories.list().then(rows => { if (active) setCategories(rows); }, () => {});
    return () => { active = false; };
  }, []);

  async function copy() {
    setCopying(true);
    setCopyError("");
    try {
      const draft = await drafts.fromBook(book.id);
      router.push(`/drafts/${draft.id}`);
    } catch (cause) {
      setCopyError(cause instanceof Error ? cause.message : "无法创建草稿，请重试。");
      setCopying(false);
    }
  }

  async function publishToR2() {
    setPublishing(true);
    setPublishNotice(undefined);
    try {
      const response = await fetch(`/api/books/${book.id}/r2-export`, { method: "POST" });
      const result = await response.json().catch(() => null) as { error?: string; keys?: string[] } | null;
      if (!response.ok) throw new Error(result?.error || "发布到 R2 失败，请稍后再试。");
      setPublishNotice({ tone: "success", text: `已发布到 R2（封面、内页和 book.json 共 ${result?.keys?.length ?? 0} 个对象）。` });
    } catch (cause) {
      setPublishNotice({ tone: "error", text: cause instanceof Error ? cause.message : "发布到 R2 失败，请稍后再试。" });
    } finally {
      setPublishing(false);
    }
  }

  async function changeCategory(next: string) {
    setSavingCategory(true);
    setCategoryNotice(undefined);
    try {
      const updated = await books.setCategory(book.id, next || null);
      setCategoryId(updated.categoryId);
      setCategoryNotice({
        tone: "success",
        text: updated.category ? `已归入「${updated.category}」。` : "已移出分类，归为未分类。",
      });
    } catch (cause) {
      setCategoryNotice({ tone: "error", text: cause instanceof Error ? cause.message : "分类保存失败，请稍后再试。" });
    } finally {
      setSavingCategory(false);
    }
  }

  async function changeVisibility(next: boolean) {
    setSavingVisibility(true);
    setVisibilityNotice(undefined);
    try {
      const updated = await books.setPublic(book.id, next);
      setIsPublic(updated.isPublic);
      setVisibilityConfirm(false);
      setVisibilityNotice({
        tone: "success",
        text: next ? "已设为公开，首页会展示这本绘本。" : "已取消公开，首页不再展示这本绘本。",
      });
    } catch (cause) {
      setVisibilityNotice({ tone: "error", text: cause instanceof Error ? cause.message : "公开设置保存失败，请稍后再试。" });
    } finally {
      setSavingVisibility(false);
    }
  }

  return <main className={styles.reader}>
    {/* One @font-face per distinct registry font; the URL carries the book text. */}
    {[...new Set([book.layoutStyle.fontId, book.layoutStyle.cover?.fontId, book.layoutStyle.back?.fontId])]
      .filter((fontId): fontId is string => Boolean(fontId))
      .map((fontId) => (
        <BookFontFace key={fontId} fontId={fontId}
          text={`${book.title}${book.summary}${pages.map((item) => item.text).join("")}`} />
      ))}
    <PageHeader title={book.title} actions={<>
      <Button variant="secondary" onClick={() => { setConfirm(true); setSpeaking(false); setCopyError(""); }}><PencilSimple />编辑</Button>
      <a className={styles.export} href={`/api/books/${book.id}/export`} download><DownloadSimple />导出 ZIP</a>
      <Button variant="secondary" onClick={() => setExportOpen(true)}><DownloadSimple />导出 PDF</Button>
      <Button variant="secondary" busy={savingVisibility} disabled={savingVisibility}
        onClick={() => isPublic ? void changeVisibility(false) : setVisibilityConfirm(true)}>
        <Globe />{isPublic ? "取消公开" : "设为公开"}
      </Button>
      <Button variant="secondary" busy={publishing} disabled={publishing} onClick={() => void publishToR2()}><CloudArrowUp />{publishing ? "正在发布…" : "发布到 R2"}</Button>
    </>} />
    {saveError && <Toast tone="error" onClose={() => setSaveError("")}>{saveError}</Toast>}
    {audioError && <Toast tone="error" onClose={() => setAudioError("")}>{audioError}</Toast>}
    {publishNotice && <Toast tone={publishNotice.tone} onClose={() => setPublishNotice(undefined)}>{publishNotice.text}</Toast>}
    {visibilityNotice && <Toast tone={visibilityNotice.tone} onClose={() => setVisibilityNotice(undefined)}>{visibilityNotice.text}</Toast>}
    {categoryNotice && <Toast tone={categoryNotice.tone} onClose={() => setCategoryNotice(undefined)}>{categoryNotice.text}</Toast>}
    <div className={styles.categoryBar}>
      <label htmlFor="book-category">分类</label>
      <select id="book-category" value={categoryId ?? ""} disabled={savingCategory}
        onChange={event => void changeCategory(event.target.value)}>
        <option value="">未分类</option>
        {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select>
      {savingCategory && <small role="status">正在保存…</small>}
      {!categories.length && !savingCategory && <small>还没有分类，可在<Link href="/me/books">我的绘本</Link>里新建。</small>}
    </div>
    <article className={styles.stage} aria-label={caption}
      onTouchStart={event => {
        const point = event.touches[0];
        touch.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : undefined;
      }} onTouchCancel={() => { touch.current = undefined; }}
      onTouchEnd={event => {
        const point = event.changedTouches[0];
        if (!touch.current || !point) return;
        const dx = point.clientX - touch.current.x;
        const dy = point.clientY - touch.current.y;
        touch.current = undefined;
        if (Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.5)) setIndex(i => Math.min(last, Math.max(0, i + (dx < 0 ? 1 : -1))));
      }}>
      <PageFrame
        variant={entry.kind}
        tokens={pageSnapshot}
        elements={pageSnapshot.elements}
        label={pageSnapshot.label}
        title={entry.kind === "cover" ? (entry.text.trim() || book.title) : undefined}
        summary={book.summary}
        text={entry.text}
        isbn={book.isbn}
        imageUrl={imageUrl}
        imageAlt={`${book.title} · ${caption}插画`}
        onImageError={() => setMissingImage(imageUrl || "")}
      />
      {currentImage && !imageUrl && <p className={styles.imageNote} role="status">此页插画暂不可用</p>}
    </article>
    <footer className={styles.controls}>
      <IconButton label="上一页" disabled={!index} onClick={() => setIndex(index - 1)}><ArrowLeft /></IconButton>
      <span className={styles.counter}>{index + 1} / {last + 1}</span>
      <Button variant={speaking ? "primary" : "secondary"} disabled={!narration} aria-pressed={speaking}
        onClick={() => { setAudioError(""); setSpeaking(!speaking); }}>
        {speaking ? <Stop weight="fill" /> : <SpeakerHigh />}{speaking ? "关闭朗读" : "开始朗读"}
      </Button>
      <IconButton label={index === last ? "再读一遍" : "下一页"} onClick={() => setIndex(index === last ? 0 : index + 1)}>
        {index === last ? <ArrowCounterClockwise /> : <ArrowRight />}
      </IconButton>
      {speaking && loadingAudio && <small role="status">正在准备朗读…</small>}
    </footer>
    {process.env.NEXT_PUBLIC_STORY_VIDEO_ENABLED !== "0" && <details className={styles.video}
      onToggle={event => { if (event.currentTarget.open) setVideoOpen(true); }}>
      <summary>制作绘本视频</summary>
      {videoOpen && <StoryVideoPanel title={book.title} label={book.layoutStyle.label.text}
        disabled={false} totalPages={book.pages.length}
        familyCharacterId={book.characters.find(c => c.familyCharacterId)?.familyCharacterId}
        pages={book.pages.map(p => ({
          page: p.page + 1, zhText: p.text.trim() || (p.kind === "cover" ? book.title : ""), enText: "",
          illustrationPrompt: "", imageUrl: p.imageUrl, imageStatus: p.imageUrl ? "complete" : "failed",
        }))} />}
    </details>}
    {confirm && <AdaptivePanel title="编辑绘本" onClose={() => { if (!copying) setConfirm(false); }}>
      <p>将创建新草稿，复制《{book.title}》的页面、插画和角色。原绘本不会被修改。</p>
      {copyError && <Toast tone="error">{copyError}</Toast>}
      <div className={styles.actions}>
        <Button variant="secondary" disabled={copying} onClick={() => setConfirm(false)}>取消</Button>
        <Button busy={copying} onClick={() => void copy()}>{copying ? "正在复制…" : "创建新草稿"}</Button>
      </div>
    </AdaptivePanel>}
    {visibilityConfirm && <AdaptivePanel title="设为公开绘本" onClose={() => { if (!savingVisibility) setVisibilityConfirm(false); }}>
      <p>《{book.title}》会出现在首页，排在内置示例绘本之前；任何打开网站的人都能看到封面、每一页的文字和插画。你随时可以取消公开。</p>
      <div className={styles.actions}>
        <Button variant="secondary" disabled={savingVisibility} onClick={() => setVisibilityConfirm(false)}>取消</Button>
        <Button busy={savingVisibility} onClick={() => void changeVisibility(true)}>{savingVisibility ? "正在保存…" : "确认公开"}</Button>
      </div>
    </AdaptivePanel>}
    {exportOpen && <AdaptivePanel title="导出 PDF" onClose={() => setExportOpen(false)}>
      <Segmented label="PDF 版本" value={exportLayout} onChange={setExportLayout} options={[
        { value: "single", label: "普通版" },
        { value: "booklet", label: "A4 小册子版" },
      ]} />
      {exportLayout === "single"
        ? <p className={styles.exportNote}>每页一张 A5，适合屏幕阅读，也可以用普通方式打印。</p>
        : <div className={styles.exportNote}>
            <p>双面打印后对折，就是一册 A5 小书。</p>
            <ul>
              <li>纸张选 A4，缩放选 100%，不要勾「适合页面」。</li>
              <li>勾选双面打印；印完先对折第一张，确认封面在右侧，翻开的正文没有倒置。</li>
            </ul>
            <button type="button" className={styles.exportSwap} onClick={() => {
              const next = exportDuplex === "short" ? "long" : "short";
              setExportDuplex(next);
              window.location.href = pdfHref("booklet", next);
            }}>印出来背面倒了？换一种拼版</button>
          </div>}
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => setExportOpen(false)}>取消</Button>
        <Button onClick={() => {
          window.location.href = pdfHref(exportLayout, exportDuplex);
          setExportOpen(false);
        }}>导出</Button>
      </div>
    </AdaptivePanel>}
  </main>;
}
