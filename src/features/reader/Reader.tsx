"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowCounterClockwise, DownloadSimple, PencilSimple, SpeakerHigh, Stop } from "@phosphor-icons/react";
import PageFrame from "@/components/book/PageFrame";
import { books, drafts } from "@/lib/client-content";
import { sequenceBookPages } from "@/lib/book-layout";
import type { PublishedBook } from "@/lib/books/book-model";
import { Button, EmptyState, IconButton, PageHeader, Toast } from "@/ui";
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
  const sequence = sequenceBookPages(book.pages);
  const startIndex = Math.max(0, sequence.findIndex(entry => !entry.blank && entry.page === book.pages[start]));
  const [index, setIndex] = useState(startIndex);
  const [saveError, setSaveError] = useState(unavailable ? "暂时无法读取上次进度，从封面开始阅读。" : "");
  const [speaking, setSpeaking] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [missingImage, setMissingImage] = useState("");
  const [videoOpen, setVideoOpen] = useState(false);
  const skipRestore = useRef(unavailable);
  const touch = useRef<{ x: number; y: number }>();
  const last = sequence.length - 1;
  const entry = sequence[index];
  const currentImage = entry.blank ? undefined : entry.page.imageUrl;
  const imageUrl = currentImage && currentImage !== missingImage ? currentImage : undefined;
  const caption = entry.blank ? "空白页"
    : entry.page.kind === "cover" ? "封面"
      : entry.page.kind === "back" ? "封底 · 已读完"
        : `第 ${entry.page.page} 页`;
  const narration = entry.blank ? "" : entry.page.text.trim() || (entry.page.kind === "cover" ? book.title : "");
  // Progress stays page-index based (cover=0, inner pages, back). The derived
  // blank pages map to the page they follow so old saved positions still work.
  const contentPage = entry.blank
    ? (entry.key === "blank-after-cover" ? 0 : book.pages.length - 1)
    : book.pages.indexOf(entry.page);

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

  return <main className={styles.reader}>
    <PageHeader title={book.title} actions={<>
      <Button variant="secondary" onClick={() => { setConfirm(true); setSpeaking(false); setCopyError(""); }}><PencilSimple />编辑</Button>
      <a className={styles.export} href={`/api/books/${book.id}/export`} download><DownloadSimple />导出 ZIP</a>
      <a className={styles.export} href={`/api/books/${book.id}/pdf`} download><DownloadSimple />导出 PDF</a>
    </>} />
    {saveError && <Toast tone="error" onClose={() => setSaveError("")}>{saveError}</Toast>}
    {audioError && <Toast tone="error" onClose={() => setAudioError("")}>{audioError}</Toast>}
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
      {entry.blank ? <PageFrame variant="blank" tokens={book.layoutStyle} /> : <PageFrame
        variant={entry.page.kind}
        tokens={book.layoutStyle}
        label={book.layoutStyle.label}
        title={entry.page.kind === "cover" ? (entry.page.text.trim() || book.title) : undefined}
        summary={book.summary}
        text={entry.page.text}
        isbn={book.isbn}
        imageUrl={imageUrl}
        imageAlt={`${book.title} · ${caption}插画`}
        onImageError={() => setMissingImage(imageUrl || "")}
      />}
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
  </main>;
}
