"use client";

import Link from "next/link";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CaretLeft, CaretRight, ClockCounterClockwise, ImageSquare } from "@phosphor-icons/react";
import { ContentError, bookStyles, books as bookApi, contentRequest, drafts } from "@/lib/client-content";
import type { BookStyleOptions } from "@/lib/client-content";
import {
  resolveBookPageSnapshot,
  type BookLabel,
  type BookPageElementDefaults,
  type BookPageSnapshot,
  type BookStyleTokens,
} from "@/lib/book-layout";
import { BOOK_FONT_PREVIEW_TEXT, resolvePageFontStacks } from "@/lib/fonts/font-catalog";
import {
  applyDraftPages,
  currentRevision,
  pageCharacters,
  withRecognizedCharacters,
  type DraftPage,
  type DraftRevision,
  type DraftRevisionSummary,
  type RecognizedDraftCharacter,
  type StoryDraft,
  type StoryDraftView,
  type GeneratedBoard,
} from "@/lib/drafts/draft-model";
import { pollDraftIllustrationTask } from "@/lib/draft-task-poll";
import { pollTextTask } from "@/lib/text-task-poll";
import { regenerate } from "../panels/board";
import { Button, EmptyState, Field, IconButton, PageHeader, Segmented, Tabs, Toast } from "@/ui";
import AdaptivePanel from "@/shell/AdaptivePanel";
import Storyboard from "../panels/Storyboard";
import Cast from "../panels/Cast";
import PageStyle from "./PageStyle";
import PageFrame from "@/components/book/PageFrame";
import BookFontFace from "@/components/book/BookFontFace";
import { illustrationInput, imageLabel, imageLimit, pageName, SaveQueue, textChanges, unfinishedPages, updatePage } from "./editing";
import {
  NEW_BOOK_TARGET,
  defaultPublishTarget,
  publishTargetOptions,
  type PublishTargetOption,
} from "./publishing";
import styles from "./Studio.module.css";

const tabs = [
  { value: "board", label: "分镜" }, { value: "pages", label: "页面" },
  { value: "cast", label: "角色" }, { value: "preview", label: "预览" },
] as const;
const message = (error: unknown) => error instanceof Error ? error.message : "暂时无法操作，请重试。";
const aborted = (error: unknown) => error instanceof DOMException && error.name === "AbortError";
/** Background tasks are polled by id; the POST connection is not kept open. */
const taskUrl = (path: string, taskId: string) => `/api/${path}?taskId=${encodeURIComponent(taskId)}`;
type AssistAction = "board" | "description" | "cast";

/** A picture that only exists in this tab until the next load of the draft. */
type IllustrationView = {
  status: "pending" | "complete" | "failed";
  imageUrl?: string;
  error?: string;
};

export default function Studio({ id }: { id: string }) {
  const [initial, setInitial] = useState<StoryDraftView>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setError("");
    drafts.get(id).then(draft => {
      if (live) setInitial(draft);
    }, cause => {
      if (live) setError(cause instanceof ContentError && cause.status === 404 ? "这份草稿不存在或已删除" : message(cause));
    });
    return () => { live = false; };
  }, [id]);
  if (error) return <EmptyState title={error} action={<Link href="/me/drafts">我的草稿</Link>} />;
  return initial?.id === id ? <Workspace key={id} initial={initial} /> : <p role="status">正在翻开草稿…</p>;
}

function Workspace({ initial }: { initial: StoryDraftView }) {
  const query = useSearchParams();
  const tab = tabs.find(t => t.value === query.get("tab"))?.value ?? "board";
  const [draft, setDraft] = useState<StoryDraftView>(initial);
  const latest = useRef<StoryDraftView>(initial);
  const persisted = useRef<StoryDraftView>(initial);
  const [layoutStyle, setLayoutStyle] = useState<BookStyleTokens>(initial.layoutStyle);
  const [label, setLabel] = useState<BookLabel>(initial.label);
  const [elementDefaults, setElementDefaults] = useState<BookPageElementDefaults>(initial.pageElements);
  const [styleOptions, setStyleOptions] = useState<BookStyleOptions>();
  const [pageId, setPageId] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versionLabel, setVersionLabel] = useState("");
  const [versionPin, setVersionPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ai, setAi] = useState<Record<AssistAction, boolean>>({ board: false, description: false, cast: false });
  const assistRunning = useRef(new Set<AssistAction>());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [bookId, setBookId] = useState("");
  const [published, setPublished] = useState<"new" | "replace">("new");
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishTargets, setPublishTargets] = useState<PublishTargetOption[]>([]);
  const [publishChoice, setPublishChoice] = useState(NEW_BOOK_TARGET);
  const [publishError, setPublishError] = useState("");
  const [publishLoading, setPublishLoading] = useState(false);
  const requests = useRef(new Set<string>());
  const checkpointChain = useRef<Promise<void>>(Promise.resolve());
  const [views, setViews] = useState<Record<string, IllustrationView>>({});
  const mounted = useRef(true);
  useEffect(() => {
    let live = true;
    bookStyles.get().then(
      result => { if (live) setStyleOptions(result); },
      () => undefined,
    );
    return () => { live = false; };
  }, []);
  const { pages, revision } = currentRevision(draft);
  const index = Math.max(0, pages.findIndex(p => p.id === pageId));
  const source = pages[index];
  // The overlay only carries pixels the server already owns; it is never
  // written back into the draft, so autosave cannot resurrect a stale image.
  const view = (item: DraftPage): DraftPage => {
    const job = views[item.id];
    if (!job) return item;
    return job.status === "complete"
      ? { ...item, imageStatus: "complete", imageUrl: job.imageUrl, imageError: job.error }
      : { ...item, imageStatus: job.status, imageError: job.error };
  };
  const shown = pages.map(view);
  const page = view(source);
  const basePageStyle: BookPageSnapshot = { ...layoutStyle, label };
  // The server resolves saved stacks; for an unsaved font pick resolve it from
  // the registry so the canvas switches the moment the dropdown changes. The
  // same applies per element: a slider or font change must be visible at once.
  const withFontStack = (snapshot: BookPageSnapshot): BookPageSnapshot =>
    resolvePageFontStacks(snapshot, styleOptions?.fonts ?? []);
  const pageStyle = page.kind === "inner"
    ? withFontStack(basePageStyle)
    : withFontStack(resolveBookPageSnapshot(
      basePageStyle,
      page.kind === "cover" ? draft.coverStyle : draft.backStyle,
      page.kind === "cover" ? elementDefaults.cover : elementDefaults.back,
    ));
  // The editor's placeholders and colour swatches must show the value a blank
  // field would fall back to: page-level draft overrides + admin element
  // defaults, but not this draft's element overrides.
  const pageBaseStyle = page.kind === "inner" ? pageStyle : withFontStack(resolveBookPageSnapshot(
    basePageStyle,
    { ...(page.kind === "cover" ? draft.coverStyle : draft.backStyle), elements: undefined },
    page.kind === "cover" ? elementDefaults.cover : elementDefaults.back,
  ));
  const unfinished = unfinishedPages(shown);
  const [queue] = useState(() => new SaveQueue<StoryDraftView>(async value => {
    const changes = textChanges(persisted.current, value);
    await drafts.update(value.id, {
      ...(changes === null ? { pages: currentRevision(value).pages } : changes.length ? { pageTexts: changes } : {}),
      style: value.style, theme: value.theme, summary: value.summary, isbn: value.isbn,
      coverStyle: value.coverStyle ?? null, backStyle: value.backStyle ?? null,
      characters: value.characters,
    });
    persisted.current = value;
    if (latest.current === value) { setSaving(false); setSaveError(""); }
  }, cause => { setSaving(false); setSaveError(message(cause)); }));

  function acceptVersions(next: StoryDraftView) {
    // A background checkpoint must never overwrite typing that happened while
    // its request was in flight; only the revision list belongs to the response.
    const current = { ...latest.current, revisions: next.revisions };
    latest.current = current;
    setDraft(current);
    persisted.current = { ...persisted.current, revisions: next.revisions };
  }

  function checkpoint(options: { label?: string; pin?: boolean } = {}) {
    const run = checkpointChain.current.then(async () => {
      await queue.flush();
      const result = await drafts.snapshot(initial.id, options);
      acceptVersions(result.draft);
    });
    checkpointChain.current = run.catch(() => undefined);
    return run;
  }

  function backgroundCheckpoint() {
    void checkpoint().catch(cause => setSaveError(message(cause)));
  }

  useEffect(() => {
    const flush = () => { void queue.flush().catch(cause => setSaveError(message(cause))); };
    const hide = () => {
      if (latest.current === persisted.current) return;
      const before = new Map(currentRevision(persisted.current).pages.map(p => [p.id, p]));
      const pageTexts = currentRevision(latest.current).pages.filter(p => {
        const old = before.get(p.id);
        return old && (old.text !== p.text || old.description !== p.description ||
          JSON.stringify(old.characterIds ?? null) !== JSON.stringify(p.characterIds ?? null));
      }).map(({ id, text, description, characterIds }) => ({ id, text, description, characterIds }));
      if (pageTexts.length) void fetch(`/api/drafts/${initial.id}`, {
        method: "PATCH", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageTexts }),
      }).catch(() => undefined);
      flush();
    };
    const visibility = () => { if (document.hidden) hide(); };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
      flush();
    };
  }, [queue, initial.id]);

  /** Follows a task until it ends; shared by new runs and resumed ones. */
  async function follow(pageIdValue: string, taskId: string) {
    try {
      const result = await pollDraftIllustrationTask(taskId, {
        isActive: () => mounted.current && requests.current.has(pageIdValue),
      });
      if (!mounted.current) return;
      setViews(current => ({
        ...current,
        [pageIdValue]: result.status === "complete"
          ? { status: "complete", imageUrl: result.page.imageUrl, error: result.page.imageError }
          : { status: "failed", error: result.error },
      }));
    } catch (cause) {
      if (!mounted.current || aborted(cause)) return;
      setViews(current => ({ ...current, [pageIdValue]: { status: "failed", error: message(cause) } }));
      setError(message(cause));
    }
  }

  // A page still owned by a task from this process keeps running across a
  // reload; pick it back up instead of showing a spinner nobody drives.
  useEffect(() => {
    mounted.current = true;
    for (const item of currentRevision(initial).pages) {
      if (item.imageStatus === "pending" && item.imageJobId && !requests.current.has(item.id)) {
        requests.current.add(item.id);
        setViews(current => ({ ...current, [item.id]: { status: "pending" } }));
        void follow(item.id, item.imageJobId).finally(() => requests.current.delete(item.id));
      }
    }
    return () => { mounted.current = false; };
  }, [initial]);

  function switchTab(next: string) {
    if (busy) return;
    setNotice("");
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
    backgroundCheckpoint();
  }

  function selectPage(id: string) {
    setPageId(id);
    backgroundCheckpoint();
  }

  function change(next: StoryDraftView, immediate = false) {
    if (next === latest.current) return;
    latest.current = next;
    setDraft(next);
    setSaving(true);
    setSaveError("");
    queue.schedule(next, immediate ? 0 : 350);
  }

  function changeCharacters(characters: StoryDraft["characters"]) {
    const current = latest.current;
    const validIds = new Set(characters.map(character => character.id));
    const pages = currentRevision(current).pages.map(page => page.characterIds === undefined
      ? page
      : { ...page, characterIds: page.characterIds.filter(id => validIds.has(id)) });
    change(applyDraftPages({ ...current, characters }, pages));
  }

  async function assist(action: AssistAction, instruction = "") {
    if (busy || assistRunning.current.has(action)) return;
    assistRunning.current.add(action);
    // The task keeps running server-side; this only decides whether the page
    // still wants the result.
    const alive = { isActive: () => mounted.current };
    setAi(current => ({ ...current, [action]: true }));
    setError(""); setNotice("");
    try {
      if (action === "board") await checkpoint();
      else await queue.flush();
      const requestDraft = latest.current;
      const sourcePages = currentRevision(requestDraft).pages;
      if (action === "board") {
        const pageSignature = sourcePages.map(item => item.id).join("|");
        const { taskId } = await contentRequest<{ taskId: string }>(`drafts/${draft.id}/board`, "POST", {
          pages: sourcePages.map(({ text, description, kind }) => ({ text, description, kind })), instruction,
        });
        const result = await pollTextTask<GeneratedBoard>(taskUrl(`drafts/${draft.id}/board`, taskId), alive);
        const latestPages = currentRevision(latest.current).pages;
        if (latestPages.map(item => item.id).join("|") !== pageSignature) {
          throw new Error("生成期间页面已变化，分镜结果未应用。");
        }
        change(applyDraftPages(latest.current, regenerate(latestPages, result)), true);
      } else if (action === "description") {
        const target = page;
        const { taskId } = await contentRequest<{ taskId: string }>(`drafts/${draft.id}/description`, "POST", { page: target.page });
        const result = await pollTextTask<{ description: string }>(taskUrl(`drafts/${draft.id}/description`, taskId), alive);
        if (!result.description?.trim() || result.description.length > 4000) throw new Error("AI 画面描述无效，原描述已保留。");
        if (currentRevision(latest.current).pages[target.page]?.id !== target.id) {
          throw new Error("页面顺序已变化，画面描述未应用。");
        }
        change(updatePage(latest.current, target.id, { description: result.description.trim() }), true);
      } else {
        const innerPages = sourcePages.filter(p => p.kind === "inner");
        const storyText = innerPages.map(p => p.text).join("\n");
        const { taskId } = await contentRequest<{ taskId: string }>("character-recognition", "POST", {
          storyText,
          pageTexts: innerPages.map(p => p.text),
        });
        const result = await pollTextTask<{ characters: RecognizedDraftCharacter[] }>(taskUrl("character-recognition", taskId), alive);
        const current = latest.current;
        const next = withRecognizedCharacters(current, result.characters);
        const signature = (value: StoryDraftView) => JSON.stringify({
          characters: value.characters.map(({ id, name, recognizedName, role, appearance }) =>
            ({ id, name, recognizedName, role, appearance })),
          pages: currentRevision(value).pages.map(page => page.characterIds ?? null),
        });
        if (signature(next) === signature(current)) {
          setNotice("角色清单和出场页面没有变化。");
        } else {
          change(next, true);
          setNotice(`已更新角色清单及各页出场角色（${next.characters.length} 位）。`);
        }
      }
    } catch (cause) {
      if (!mounted.current || aborted(cause)) return;
      setError(message(cause));
    }
    finally {
      assistRunning.current.delete(action);
      setAi(current => ({ ...current, [action]: false }));
    }
  }

  async function generate(target: DraftPage) {
    const active = requests.current;
    if (busy || active.has(target.id) || active.size >= imageLimit) return;
    active.add(target.id);
    setError("");
    setViews(current => ({ ...current, [target.id]: { status: "pending" } }));
    try {
      // Freeze the exact text/style before the server starts the illustration.
      await checkpoint();
      const latestPage = currentRevision(latest.current).pages.find(item => item.id === target.id) ?? target;
      const { taskId } = await contentRequest<{ taskId: string }>(
        "draft-illustration", "POST", illustrationInput(latest.current, latestPage),
      );
      await follow(target.id, taskId);
    } catch (cause) {
      if (!mounted.current || aborted(cause)) return;
      setViews(current => ({ ...current, [target.id]: { status: "failed", error: message(cause) } }));
      setError(`${pageName(target)}：${message(cause)}`);
    } finally {
      active.delete(target.id);
    }
  }

  /** Publishing asks first: replace a chosen book or create a new one. */
  async function openPublish() {
    if (busy || requests.current.size || unfinished.length) return;
    setPublishOpen(true);
    setPublishLoading(true);
    setPublishError("");
    try {
      const options = publishTargetOptions(await bookApi.list(), draft.id);
      setPublishTargets(options);
      setPublishChoice(defaultPublishTarget(options));
    } catch (cause) {
      // Without the list only "publish as new" is safe to offer.
      setPublishTargets([]);
      setPublishChoice(NEW_BOOK_TARGET);
      setPublishError(message(cause));
    } finally {
      setPublishLoading(false);
    }
  }

  async function commit(action: "publish" | "snapshot" | number) {
    if (busy || requests.current.size || (action === "publish" && unfinished.length)) return;
    setBusy(true); setError(""); setBookId("");
    try {
      await checkpointChain.current;
      await queue.flush();
      const snapshot = typeof action === "number" ? null : await drafts.snapshot(draft.id,
        action === "snapshot" ? { label: versionLabel, pin: versionPin } : {});
      const next = typeof action === "number"
        ? await drafts.restore(draft.id, action)
        : snapshot!.draft;
      persisted.current = latest.current = next;
      setDraft(next); setLayoutStyle(next.layoutStyle); setLabel(next.label);
      setElementDefaults(next.pageElements);
      setHistoryOpen(false); setSaving(false); setSaveError("");
      if (action === "snapshot") {
        setVersionLabel(""); setVersionPin(false);
        setNotice(snapshot?.created ? "已保存为新版本。" : "内容与最新版本相同，已复用该版本。");
      }
      if (action === "publish") {
        const replacing = publishChoice !== NEW_BOOK_TARGET;
        const book = await drafts.publish(
          draft.id,
          replacing ? { bookId: publishChoice } : { asNew: true },
        );
        setPublished(replacing ? "replace" : "new");
        setBookId(book.id);
        setPublishOpen(false);
      }
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function revise(revision: number, data: { label?: string; pinned?: boolean }) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      acceptVersions(await drafts.updateRevision(draft.id, revision, data));
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function removeRevision(revision: number) {
    if (busy || !window.confirm(`确定删除第 ${revision} 版吗？当前内容不受影响。`)) return;
    setBusy(true); setError("");
    try {
      acceptVersions(await drafts.deleteRevision(draft.id, revision));
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  const preview = tab === "preview";
  const pending = requests.current.has(page.id);
  const status = page.imageStatus === "pending" && !pending ? "failed" : page.imageStatus;
  const tooMany = requests.current.size >= imageLimit;
  const selectedCharacters = pageCharacters(draft, source);
  const selectedReferenceCount = selectedCharacters
    .filter(character => character.familyCharacterId || character.referenceImage).length;
  const unfixedCharacters = selectedCharacters
    .filter(character => !character.familyCharacterId && !character.referenceImage)
    .map(character => character.name);
  const styleChoices = (styleOptions?.styles.length ? styleOptions.styles : [{ id: draft.style, name: draft.style }])
    .map(item => ({ value: item.id, label: item.name }));
  const layoutChoices = (styleOptions?.layouts.length ? styleOptions.layouts : [{ id: draft.theme, name: draft.theme }])
    .map(item => ({ value: item.id, label: item.name }));
  return <main className={styles.studio}>
    {[...new Set([
      layoutStyle.fontId,
      draft.coverStyle?.fontId,
      draft.backStyle?.fontId,
      ...Object.values(draft.coverStyle?.elements ?? {}).map(element => element?.fontId),
      ...Object.values(draft.backStyle?.elements ?? {}).map(element => element?.fontId),
    ])]
      .filter((fontId): fontId is string => Boolean(fontId))
      .map((fontId) => (
        <BookFontFace key={fontId} fontId={fontId}
          text={`${BOOK_FONT_PREVIEW_TEXT}${draft.title}${draft.summary}${pages.map((item) => item.text).join("")}`} />
      ))}
    <PageHeader title={draft.title} eyebrow={`草稿 · 第 ${revision} 版`} description={saveError ? "自动保存失败" : saving ? "正在保存…" : "已保存"}
      actions={<Button disabled={busy} variant="secondary" onClick={() => setHistoryOpen(true)}><ClockCounterClockwise />修订历史</Button>} />
    <fieldset className={styles.sharedSettings} aria-label="整本共享设置" disabled={busy} onBlur={backgroundCheckpoint}>
      <div className={styles.sharedSetting}><h2>插画风格</h2>
        <Segmented label="画风" options={styleChoices} value={draft.style}
          onChange={style => change({ ...latest.current, style })} />
      </div>
      <div className={styles.sharedSetting}><h2>版式主题</h2>
        <Segmented label="版式主题" options={layoutChoices} value={draft.theme}
          onChange={theme => {
            const option = styleOptions?.layouts.find(item => item.id === theme);
            if (option) setLayoutStyle(option.tokens);
            change({ ...latest.current, theme });
          }} />
      </div>
      <small>画风与版式主题由整份草稿共享，作用于后续页面；已有插画和已发布绘本不受影响。</small>
    </fieldset>
    {saveError && <Toast tone="error">{saveError} <Button variant="ghost" onClick={() => { setSaving(true); queue.schedule(latest.current, 0); }}>重试保存</Button></Toast>}
    {error && <Toast tone="error" onClose={() => setError("")}>{error}</Toast>}
    {notice && <Toast onClose={() => setNotice("")}>{notice}</Toast>}
    {bookId && <Toast tone="success" onClose={() => setBookId("")}>
      {published === "replace" ? "已替换绘本。" : "绘本已发布。"}<Link href={`/books/${bookId}`}>前往阅读</Link>
    </Toast>}
    <Tabs label="草稿工作区" value={tab} options={tabs} onChange={switchTab}>
      <fieldset className={styles.body} disabled={busy}>
        {tab === "board" ? <Storyboard pages={pages} onChange={next => change(applyDraftPages(latest.current, next))}
          onRebuild={instruction => void assist("board", instruction)} generating={ai.board} disabled={busy}
          onSelect={position => { selectPage(pages[position]?.id || ""); switchTab("pages"); }} />
          : tab === "cast" ? <Cast draftId={draft.id} characters={draft.characters} style={draft.style}
            onRecognize={() => void assist("cast")} recognizing={ai.cast}
            canRecognize={pages.some(p => p.kind === "inner" && p.text.trim())}
            flushSave={() => queue.flush()}
            onCharacters={changeCharacters} />
          : <div className={preview ? styles.preview : styles.layout}>
            {!preview && <div className={styles.strip} aria-label="页面缩略图">
              {shown.map(p => <button type="button" key={p.id} aria-pressed={p.id === page.id} onClick={() => selectPage(p.id)}>
                {p.imageUrl ? <Image src={p.imageUrl} width={76} height={76} alt="" /> : <ImageSquare size={30} />}
                <strong>{pageName(p)}</strong><small>{p.imageStatus === "pending" && !requests.current.has(p.id) ? "已中断" : imageLabel[p.imageStatus]}</small>
              </button>)}
            </div>}
            <div className={styles.canvas}>
              <div className={styles.frame}>
                <PageFrame
                  variant={page.kind}
                  tokens={pageStyle}
                  elements={pageStyle.elements}
                  label={pageStyle.label}
                  title={page.kind === "cover" ? (page.text.trim() || draft.title) : undefined}
                  summary={draft.summary}
                  text={page.text}
                  isbn={draft.isbn}
                  imageUrl={page.imageUrl}
                  imageAlt={pageName(page)}
                />
              </div>
              <div className={styles.turn}>
                <IconButton label="上一页" disabled={!index} onClick={() => selectPage(pages[index - 1].id)}><CaretLeft /></IconButton>
                <strong>{pageName(page)} · {index + 1} / {pages.length}</strong>
                <IconButton label="下一页" disabled={index === pages.length - 1} onClick={() => selectPage(pages[index + 1].id)}><CaretRight /></IconButton>
              </div>
            </div>
            {preview ? <div className={styles.footer}>
              {unfinished.length > 0 && <small>插画尚未完成：{unfinished.join("、")}</small>}
              <Button disabled={!!unfinished.length} busy={busy} onClick={() => void openPublish()}>发布绘本</Button>
            </div> : <div className={styles.properties} onBlur={backgroundCheckpoint}>
              {page.kind === "cover" && <PageStyle kind="cover" resolved={pageBaseStyle}
                natural={{
                  coverTitle: page.text.trim() || draft.title,
                  coverSummary: draft.summary,
                  coverLabel: label.text,
                }}
                fonts={styleOptions?.fonts ?? []} value={draft.coverStyle} disabled={busy}
                onChange={next => change({ ...latest.current, coverStyle: next })} />}
              {page.kind === "back" && <PageStyle kind="back" resolved={pageBaseStyle}
                natural={{
                  backText: page.text,
                  backLabel: label.text,
                  backNote: label.note,
                }}
                fonts={styleOptions?.fonts ?? []} value={draft.backStyle} disabled={busy}
                onChange={next => change({ ...latest.current, backStyle: next })} />}
              {page.kind === "cover" && <Field label="封面简介" hint="显示在封面的故事简介，最多 200 字">
                <textarea rows={2} maxLength={200} value={draft.summary}
                  onChange={e => change({ ...latest.current, summary: e.target.value })} />
              </Field>}
              {page.kind === "back" && <Field label="ISBN（选填）" hint="填写后在封底生成条码区；留空则不显示">
                <input maxLength={64} value={draft.isbn}
                  onChange={e => change({ ...latest.current, isbn: e.target.value })} />
              </Field>}
              <Field label="本页角色参考" hint="角色数量不限；生图服务每页最多实际上传 10 张参考图。">
                <div>
                {draft.characters.length ? <div className={styles.pageCast}>
                  {draft.characters.map(character => <label key={character.id}>
                    <input
                      type="checkbox"
                      checked={source.characterIds === undefined || source.characterIds.includes(character.id)}
                      onChange={event => {
                        const selected = new Set(source.characterIds ?? draft.characters.map(item => item.id));
                        if (event.target.checked) selected.add(character.id);
                        else selected.delete(character.id);
                        change(updatePage(latest.current, page.id, {
                          characterIds: draft.characters.filter(item => selected.has(item.id)).map(item => item.id),
                        }));
                      }}
                    />
                    <span>{character.name}</span>
                    {!character.familyCharacterId && !character.referenceImage && <small>暂无参考图</small>}
                  </label>)}
                </div> : <p className={styles.pageCastEmpty}>请先在「角色」中新增或识别角色。</p>}
                {selectedReferenceCount > 10 && <p className={styles.pageCastWarning} role="status">
                  本页选择了 {selectedReferenceCount} 个带形象的角色，实际参考图会截断为 10 张；所有角色名称和外观描述仍会用于生图。
                </p>}
                </div>
              </Field>
              <Field label="页面文字"><textarea rows={5} maxLength={4000} value={page.text}
                onChange={e => change(updatePage(latest.current, page.id, { text: e.target.value }))} /></Field>
              <Field label="画面描述"><textarea rows={4} maxLength={4000} value={page.description}
                onChange={e => change(updatePage(latest.current, page.id, { description: e.target.value }))} /></Field>
              <Button variant="secondary" busy={ai.description} disabled={busy} onClick={() => void assist("description")}>
                {ai.description ? "正在生成描述…" : "AI 生成画面描述"}
              </Button>
              <div className={styles.footer}>
                <small role="status">
                  {unfixedCharacters.length > 0 && <span>未定形象：{unfixedCharacters.join("、")}。生成结果可能不一致。 </span>}
                  {tooMany && !pending ? "已有两页正在生成" : page.imageError || imageLabel[status]}
                </small>
                <Button busy={pending} disabled={tooMany} onClick={() => void generate(source)}>
                  {pending ? "生成中…" : status === "failed" ? "重试本页" : page.imageUrl ? "重新生成插画" : "生成插画"}
                </Button>
              </div>
            </div>}
          </div>}
      </fieldset>
    </Tabs>
    {publishOpen && <AdaptivePanel title="发布绘本" onClose={() => setPublishOpen(false)}>
      <div className={styles.publish}>
        <fieldset>
          <legend>发布方式</legend>
          <label>
            <input type="radio" name="publish-target" value={NEW_BOOK_TARGET}
              checked={publishChoice === NEW_BOOK_TARGET}
              onChange={() => setPublishChoice(NEW_BOOK_TARGET)} />
            <span>发布为新绘本</span>
          </label>
          {publishTargets.length > 0 && <p className={styles.publishGroup}>替换已有绘本</p>}
          {publishTargets.map(option => <label key={option.id}>
            <input type="radio" name="publish-target" value={option.id}
              checked={publishChoice === option.id}
              onChange={() => setPublishChoice(option.id)} />
            <span>{option.title} · {option.code}{option.bound ? " · 当前草稿" : ""}</span>
          </label>)}
        </fieldset>
        <p className={styles.publishHint}>
          {publishChoice === NEW_BOOK_TARGET
            ? "会生成一本新绘本，之前发布的那本保持原样。"
            : "替换会更新这本书的封面、内页与导出包，阅读链接、收藏与公开状态保持不变。"}
        </p>
        {publishError && <Toast tone="error">{publishError}</Toast>}
        <div className={styles.footer}>
          <Button variant="secondary" onClick={() => setPublishOpen(false)}>取消</Button>
          <Button busy={busy} disabled={publishLoading} onClick={() => void commit("publish")}>确认发布</Button>
        </div>
      </div>
    </AdaptivePanel>}
    {historyOpen && <AdaptivePanel title="修订历史" onClose={() => setHistoryOpen(false)}>
      <div className={styles.history}>
        <p className={styles.historyHint}>版本保存文字、画面描述、角色选择与整本样式，不保存插画。恢复时插画按页面保留当前状态。</p>
        <div className={styles.newVersion}>
          <Field label="新版本名称（选填）" hint="最多 20 字；留空使用版本号">
            <input maxLength={20} value={versionLabel} onChange={event => setVersionLabel(event.target.value)}
              placeholder="例如：第一版定稿" />
          </Field>
          <label className={styles.pinControl}>
            <input type="checkbox" checked={versionPin} onChange={event => setVersionPin(event.target.checked)} />
            <span>钉住此版本（不被自动裁剪）</span>
          </label>
          <Button busy={busy} disabled={!!requests.current.size} onClick={() => void commit("snapshot")}>保存为新版本</Button>
        </div>
        {error && <Toast tone="error">{error}</Toast>}
        {[...draft.revisions].reverse().map(summary => <RevisionDetails
          key={summary.revision}
          draftId={draft.id}
          summary={summary}
          current={summary.revision === revision}
          busy={busy || !!requests.current.size}
          onRestore={() => void commit(summary.revision)}
          onUpdate={data => void revise(summary.revision, data)}
          onDelete={() => void removeRevision(summary.revision)}
        />)}
      </div>
    </AdaptivePanel>}
  </main>;
}

function RevisionDetails({
  draftId,
  summary,
  current,
  busy,
  onRestore,
  onUpdate,
  onDelete,
}: {
  draftId: string;
  summary: DraftRevisionSummary;
  current: boolean;
  busy: boolean;
  onRestore: () => void;
  onUpdate: (data: { label?: string; pinned?: boolean }) => void;
  onDelete: () => void;
}) {
  const [revision, setRevision] = useState<DraftRevision>();
  const [label, setLabel] = useState(summary.label ?? "");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  useEffect(() => setLabel(summary.label ?? ""), [summary.label]);

  async function load(open: boolean) {
    if (!open || revision || loading) return;
    setLoading(true); setLoadError("");
    try {
      setRevision(await drafts.getRevision(draftId, summary.revision));
    } catch (cause) { setLoadError(message(cause)); }
    finally { setLoading(false); }
  }

  return <details onToggle={event => void load(event.currentTarget.open)}>
    <summary>
      {summary.label || `第 ${summary.revision} 版`} · {new Date(summary.createdAt).toLocaleString("zh-CN")}
      {current && " · 当前"}{summary.pinned && " · 已钉住"}
    </summary>
    <div className={styles.revisionBody}>
      <small>{summary.preview || "这一版没有正文。"}</small>
      {!summary.hasMeta && <p className={styles.historyHint}>该旧版本只含页面内容，恢复时沿用当前样式。</p>}
      <div className={styles.revisionActions}>
        <Button variant="secondary" disabled={busy} onClick={() => onUpdate({ pinned: !summary.pinned })}>
          {summary.pinned ? "取消钉住" : "钉住"}
        </Button>
        {!current && <Button variant="secondary" disabled={busy} onClick={onRestore}>恢复为新版本</Button>}
        {!current && <Button variant="ghost" disabled={busy} onClick={onDelete}>删除</Button>}
      </div>
      <div className={styles.renameRevision}>
        <input aria-label={`第 ${summary.revision} 版名称`} maxLength={20} value={label}
          onChange={event => setLabel(event.target.value)} placeholder="版本名称" />
        <Button variant="secondary" disabled={busy} onClick={() => onUpdate({ label })}>保存名称</Button>
      </div>
      {loading && <p role="status">正在读取这一版…</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {revision?.pages.map(page => <div className={styles.revisionPage} key={page.id}>
        <strong>{pageName(page)}</strong><span>{page.text || "（空白）"}</span>
      </div>)}
    </div>
  </details>;
}
