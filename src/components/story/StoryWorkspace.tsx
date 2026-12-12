"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ClipboardText,
  ClockCounterClockwise,
  PenNib,
  Trash,
} from "@phosphor-icons/react";
import {
  DEFAULT_STORYBOARD_PAGE_COUNT,
  STORYBOARD_PAGE_COUNTS,
  isStoryboardPageCount,
  splitStoryIntoPages,
} from "@/lib/storyboard-split";
import {
  STORY_TEXT_MAX_LENGTH,
  createStoryText,
  deleteStoryText,
  listStoryTexts,
  saveStoryText,
  type StoryText,
  type StoryTextSource,
} from "@/lib/story-texts";
import {
  createDraft,
  deleteDraft,
  listDrafts,
  type StoryDraft,
} from "@/lib/story-drafts";
import styles from "./StoryWorkspace.module.css";

type View = "list" | "compose" | "read" | "board";

function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  if (date.toDateString() === now.toDateString()) {
    return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function excerptOf(text: string) {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > 72 ? `${single.slice(0, 72)}…` : single;
}

export default function StoryWorkspace() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [stories, setStories] = useState<StoryText[]>([]);
  const [drafts, setDrafts] = useState<StoryDraft[]>([]);
  const [view, setView] = useState<View>("list");
  const [activeStory, setActiveStory] = useState<StoryText | null>(null);
  const [composeId, setComposeId] = useState<string | null>(null);
  const [composeTitle, setComposeTitle] = useState("");
  const [composeText, setComposeText] = useState("");
  const [composeSource, setComposeSource] = useState<StoryTextSource>("written");
  const [boardPages, setBoardPages] = useState<string[]>([]);
  const [boardCount, setBoardCount] = useState<number>(DEFAULT_STORYBOARD_PAGE_COUNT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const [nextStories, nextDrafts] = await Promise.all([listStoryTexts(), listDrafts()]);
    setStories(nextStories);
    setDrafts(nextDrafts);
  }, []);

  useEffect(() => {
    let cancelled = false;
    refresh()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  function goToList() {
    setView("list");
    setActiveStory(null);
    setError("");
  }

  function startCompose(source: StoryTextSource) {
    setComposeId(null);
    setComposeTitle("");
    setComposeText("");
    setComposeSource(source);
    setError("");
    setView("compose");
  }

  function startEdit(story: StoryText) {
    setComposeId(story.id);
    setComposeTitle(story.title);
    setComposeText(story.text);
    setComposeSource(story.source);
    setError("");
    setView("compose");
  }

  async function handleSaveStory() {
    if (!composeText.trim()) {
      setError("先写下一点内容，再保存这个故事。");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const record = composeId
        ? await saveStoryText(composeId, { title: composeTitle, text: composeText })
        : await createStoryText({
            title: composeTitle,
            text: composeText,
            source: composeSource,
          });
      await refresh();
      if (record) {
        setActiveStory(record);
        setView("read");
      }
    } catch {
      setError("保存失败，请检查浏览器是否允许本机存储。");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteStory(story: StoryText) {
    if (!window.confirm(`删除《${story.title}》？故事文本会从本机移除，已创建的草稿不受影响。`)) {
      return;
    }
    await deleteStoryText(story.id);
    await refresh();
    if (activeStory?.id === story.id) goToList();
  }

  async function handleDeleteDraft(draft: StoryDraft) {
    if (!window.confirm(`删除草稿《${draft.title}》？这个操作会删除它的所有版本。`)) {
      return;
    }
    await deleteDraft(draft.id);
    await refresh();
  }

  function openBoard(story: StoryText) {
    setActiveStory(story);
    setBoardCount(DEFAULT_STORYBOARD_PAGE_COUNT);
    setBoardPages(splitStoryIntoPages(story.text, DEFAULT_STORYBOARD_PAGE_COUNT));
    setError("");
    setView("board");
  }

  function changeBoardCount(count: number) {
    if (!activeStory || !isStoryboardPageCount(count)) return;
    setBoardCount(count);
    // Re-cutting always starts from the story text, so edits made here are a
    // preview only — nothing is persisted until a draft is created.
    setBoardPages(splitStoryIntoPages(activeStory.text, count));
  }

  function updateBoardPage(index: number, text: string) {
    setBoardPages((current) =>
      current.map((page, pageIndex) => (pageIndex === index ? text : page)),
    );
  }

  async function handleCreateDraft() {
    if (!activeStory) return;
    if (boardPages.every((page) => !page.trim())) {
      setError("分页内容为空，先补充一点文字再创建草稿。");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const draft = await createDraft({
        title: activeStory.title,
        innerTexts: boardPages,
        coverText: activeStory.title,
      });
      router.push(`/drafts/${draft.id}`);
    } catch {
      setError("创建草稿失败，请检查浏览器是否允许本机存储。");
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <div>
            <p className={styles.kicker}>故事</p>
            <h1 className={styles.title}>先写故事，再分页</h1>
            <p className={styles.subtitle}>
              故事只是一段文字，不带图片和固定页数。想做成绘本时，再决定分几页、每页说什么。
            </p>
          </div>
          {view === "list" ? (
            <div className={styles.actions}>
              <button type="button" className={styles.primary} onClick={() => startCompose("written")}>
                <PenNib aria-hidden="true" />
                写新故事
              </button>
              <button type="button" className={styles.ghost} onClick={() => startCompose("pasted")}>
                <ClipboardText aria-hidden="true" />
                粘贴文本
              </button>
              <Link href="/books" className={styles.ghost}>
                <BookOpen aria-hidden="true" />
                已发布绘本
              </Link>
            </div>
          ) : (
            <div className={styles.actions}>
              <button type="button" className={styles.ghost} onClick={goToList}>
                返回列表
              </button>
            </div>
          )}
        </header>

        {error ? (
          <p className={styles.error} role="alert" style={{ marginTop: 16 }}>
            {error}
          </p>
        ) : null}

        {view === "list" ? (
          <>
            <section className={styles.section} aria-labelledby="story-list-title">
              <div className={styles.sectionHead}>
                <h2 id="story-list-title">我的故事</h2>
                <span>{ready ? `${stories.length} 个` : "读取中…"}</span>
              </div>
              {stories.length ? (
                <div className={styles.list}>
                  {stories.map((story) => (
                    <div key={story.id} className={styles.card}>
                      <button
                        type="button"
                        className={styles.cardButton}
                        onClick={() => {
                          setActiveStory(story);
                          setView("read");
                        }}
                      >
                        <h3 className={styles.cardTitle}>{story.title}</h3>
                        <p className={styles.excerpt}>{excerptOf(story.text)}</p>
                        <p className={styles.meta}>
                          {story.text.length} 字 · 更新于 {formatWhen(story.updatedAt)}
                        </p>
                      </button>
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={`删除故事《${story.title}》`}
                        onClick={() => handleDeleteStory(story)}
                      >
                        <Trash aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.empty}>
                  <strong>还没有故事</strong>
                  写下孩子今天发生的一件小事，或者把已经写好的文字粘贴进来。
                </div>
              )}
            </section>

            <section className={styles.section} aria-labelledby="draft-list-title">
              <div className={styles.sectionHead}>
                <h2 id="draft-list-title">绘本草稿</h2>
                <span>{ready ? `${drafts.length} 个` : "读取中…"}</span>
              </div>
              {drafts.length ? (
                <div className={styles.list}>
                  {drafts.map((draft) => {
                    const current = draft.revisions[draft.revisions.length - 1];
                    return (
                      <div key={draft.id} className={styles.card}>
                        <button
                          type="button"
                          className={styles.cardButton}
                          onClick={() => router.push(`/drafts/${draft.id}`)}
                        >
                          <h3 className={styles.cardTitle}>{draft.title}</h3>
                          <p className={styles.excerpt}>
                            {current.pageCount} 页内页 · 封面与尾页另计
                          </p>
                          <p className={styles.meta}>
                            第 {current.revision} 版 · 更新于 {formatWhen(draft.updatedAt)}
                          </p>
                        </button>
                        <button
                          type="button"
                          className={styles.iconButton}
                          aria-label={`删除草稿《${draft.title}》`}
                          onClick={() => handleDeleteDraft(draft)}
                        >
                          <Trash aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.empty}>
                  <strong>还没有草稿</strong>
                  打开一个故事，点「做成分页绘本」，就会在这里看到草稿。
                </div>
              )}
            </section>
          </>
        ) : null}

        {view === "compose" ? (
          <>
            <div className={styles.form}>
              <label className={styles.label}>
                标题（可留空）
                <input
                  className={styles.input}
                  value={composeTitle}
                  maxLength={40}
                  placeholder="留空就用第一句话当标题"
                  onChange={(event) => setComposeTitle(event.target.value)}
                />
              </label>
              <label className={styles.label}>
                {composeSource === "pasted" ? "粘贴故事文本" : "故事正文"}
                <textarea
                  className={styles.textarea}
                  value={composeText}
                  maxLength={STORY_TEXT_MAX_LENGTH}
                  placeholder={
                    composeSource === "pasted"
                      ? "把已经写好的故事粘贴到这里"
                      : "例如：今天小满第一次自己系好了鞋带，虽然打成了两个结，但她坚持不要帮忙。"
                  }
                  onChange={(event) => setComposeText(event.target.value)}
                />
                <span className={styles.counter}>
                  {composeText.length} / {STORY_TEXT_MAX_LENGTH}
                </span>
              </label>
              <div className={styles.formActions}>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={busy}
                  onClick={handleSaveStory}
                >
                  {busy ? "保存中…" : "保存故事"}
                </button>
                <button type="button" className={styles.ghost} onClick={goToList}>
                  取消
                </button>
              </div>
            </div>
          </>
        ) : null}

        {view === "read" && activeStory ? (
          <div className={styles.reader}>
            <h2 className={styles.readerTitle}>{activeStory.title}</h2>
            <p className={styles.readerMeta}>
              {activeStory.text.length} 字 · 更新于 {formatWhen(activeStory.updatedAt)}
            </p>
            <p className={styles.readerBody}>{activeStory.text}</p>
            <div className={styles.formActions}>
              <button
                type="button"
                className={styles.primary}
                onClick={() => openBoard(activeStory)}
              >
                做成分页绘本
                <ArrowRight aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => startEdit(activeStory)}
              >
                编辑文本
              </button>
            </div>
          </div>
        ) : null}

        {view === "board" && activeStory ? (
          <>
            <p className={styles.note}>
              这一步不会保存。选好页数、改好每页文字，创建草稿时才会留下这份分页。
            </p>
            <div className={styles.boardHead}>
              <div className={styles.counterGroup} role="group" aria-label="内页页数">
                {STORYBOARD_PAGE_COUNTS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    className={styles.counterButton}
                    aria-pressed={boardCount === count}
                    onClick={() => changeBoardCount(count)}
                  >
                    {count} 页
                  </button>
                ))}
              </div>
            </div>
            <p className={styles.note}>
              内页 {boardCount} 页，加上封面和尾页共 {boardCount + 2} 页。调整页数会按原文重新切分，手动修改的内容会重来。
            </p>
            <div className={styles.pageList}>
              {boardPages.map((text, index) => (
                <div key={index} className={styles.pageItem}>
                  <div className={styles.pageLabel}>
                    <span>第 {index + 1} 页</span>
                    <em>{text.length} 字</em>
                  </div>
                  <textarea
                    className={styles.pageText}
                    value={text}
                    onChange={(event) => updateBoardPage(index, event.target.value)}
                    aria-label={`第 ${index + 1} 页文字`}
                  />
                </div>
              ))}
            </div>
            <div className={styles.formActions} style={{ marginTop: 18 }}>
              <button
                type="button"
                className={styles.primary}
                disabled={busy}
                onClick={handleCreateDraft}
              >
                {busy ? "创建中…" : "创建草稿"}
              </button>
              <button type="button" className={styles.ghost} onClick={goToList}>
                取消
              </button>
            </div>
            <p className={styles.hint}>
              <ClockCounterClockwise aria-hidden="true" /> 草稿会保存在本机，之后还能改文字、加插画。
            </p>
          </>
        ) : null}
      </div>
    </main>
  );
}
