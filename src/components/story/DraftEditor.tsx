"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, X } from "@phosphor-icons/react";
import { describeStoryboardPage } from "@/lib/storyboard-split";
import {
  DRAFT_CHARACTER_ROLE_LABELS,
  createLibraryDraftCharacter,
  extractCharactersFromStory,
  mergeDraftCharacters,
  type DraftCharacter,
} from "@/lib/draft-characters";
import { loadFamilyData } from "@/lib/repositories/family-character-repository";
import {
  currentRevision,
  getDraft,
  ILLUSTRATION_STYLES,
  renameDraft,
  restoreRevision,
  saveDraftCharacters,
  saveDraftPages,
  saveDraftStyle,
  type DraftPage,
  type StoryDraft,
} from "@/lib/story-drafts";
import {
  listPublishedBooks,
  publishDraft,
} from "@/lib/books/client-books";
import type { PublishedBook } from "@/lib/books/book-model";
import type { IllustrationStyle } from "@/types";
import styles from "./DraftEditor.module.css";

type SaveStatus = "idle" | "saving" | "saved";

type LibraryCharacter = {
  id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description: string | null;
  source_photo_path: string | null;
  canonical_photo_path: string | null;
  cartoonize: boolean;
};

function libraryPhotoPath(character: LibraryCharacter) {
  return character.cartoonize === false
    ? character.source_photo_path || character.canonical_photo_path
    : character.canonical_photo_path || character.source_photo_path;
}

function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

export default function DraftEditor({ draftId }: { draftId: string }) {
  const [draft, setDraft] = useState<StoryDraft | null>(null);
  const [pages, setPages] = useState<DraftPage[]>([]);
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const [characters, setCharacters] = useState<DraftCharacter[]>([]);
  const [characterNote, setCharacterNote] = useState("");
  const [style, setStyle] = useState<IllustrationStyle>("watercolor");
  const [imageBusyPage, setImageBusyPage] = useState<number | null>(null);
  const [imageNote, setImageNote] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [libraryChoices, setLibraryChoices] = useState<
    Array<LibraryCharacter & { photoUrl?: string }>
  >([]);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishBooks, setPublishBooks] = useState<PublishedBook[] | null>(null);
  const [publishAuth, setPublishAuth] = useState<"unknown" | "signed-in" | "signed-out">(
    "unknown",
  );
  const [publishTarget, setPublishTarget] = useState<"new" | string>("new");
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishNote, setPublishNote] = useState("");
  const [publishError, setPublishError] = useState("");
  const [publishedBookId, setPublishedBookId] = useState("");
  const hydratedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getDraft(draftId)
      .then((record) => {
        if (cancelled) return;
        if (!record) {
          setMissing(true);
          return;
        }
        setDraft(record);
        setTitle(record.title);
        setPages(currentRevision(record).pages);
        setCharacters(record.characters);
        setStyle(record.style);
        hydratedRef.current = true;
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [draftId]);

  // Autosave: the draft has no save button. Every edit lands in the newest
  // revision after a short pause.
  useEffect(() => {
    if (!hydratedRef.current) return;
    setStatus("saving");
    const timer = window.setTimeout(() => {
      saveDraftPages(draftId, pages)
        .then((next) => {
          if (!next) return;
          setDraft(next);
          setStatus("saved");
        })
        .catch(() => setStatus("idle"));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [draftId, pages]);

  const updatePage = useCallback((pageNumber: number, text: string) => {
    setPages((current) =>
      current.map((page) =>
        page.page === pageNumber
          ? {
              ...page,
              text,
              description:
                page.kind === "inner" ? describeStoryboardPage(text) : page.description,
            }
          : page,
      ),
    );
  }, []);

  async function handleRename() {
    const next = title.trim();
    if (!draft || !next || next === draft.title) return;
    const saved = await renameDraft(draft.id, next);
    if (saved) {
      setDraft(saved);
      setTitle(saved.title);
    }
  }

  async function handleRestore(revision: number) {
    if (!draft) return;
    const next = await restoreRevision(draft.id, revision);
    if (!next) return;
    const latest = currentRevision(next);
    setDraft(next);
    setPages(latest.pages);
    setNote(`已把第 ${revision} 版复制成第 ${latest.revision} 版，旧版本仍然保留。`);
  }

  async function persistCharacters(next: DraftCharacter[]) {
    setCharacters(next);
    const saved = await saveDraftCharacters(draftId, next);
    if (saved) setDraft(saved);
  }

  const updatePageImage = useCallback(
    (
      pageNumber: number,
      patch: { imageStatus: DraftPage["imageStatus"]; imageUrl?: string },
    ) => {
      setPages((current) =>
        current.map((page) => (page.page === pageNumber ? { ...page, ...patch } : page)),
      );
    },
    [],
  );

  async function handleStyleChange(next: IllustrationStyle) {
    setStyle(next);
    const saved = await saveDraftStyle(draftId, next);
    if (saved) setDraft(saved);
  }

  async function handleGenerateImage(page: DraftPage, innerPageCount: number) {
    if (!draft || imageBusyPage !== null) return;

    setImageBusyPage(page.page);
    setImageNote("");
    updatePageImage(page.page, { imageStatus: "pending" });
    try {
      const response = await fetch("/api/draft-illustration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draftId,
          pageKind: page.kind,
          page: page.page,
          innerPageCount,
          title: draft.title,
          text: page.text,
          description: page.description || undefined,
          style,
          characters: characters.map((character) => ({
            name: character.name,
            role: character.role,
            appearance: character.appearance,
            familyCharacterId: character.familyCharacterId,
          })),
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | { imageUrl?: string; error?: string }
        | null;

      if (!response.ok || !body?.imageUrl) {
        updatePageImage(page.page, { imageStatus: "failed" });
        setImageNote(
          response.status === 401
            ? "登录后才能生成插画。"
            : body?.error || "这一页没有生成成功，请稍后再试。",
        );
        return;
      }

      updatePageImage(page.page, {
        imageStatus: "complete",
        imageUrl: body.imageUrl,
      });
    } catch {
      updatePageImage(page.page, { imageStatus: "failed" });
      setImageNote("网络中断，这一页没有生成成功。");
    } finally {
      setImageBusyPage(null);
    }
  }

  async function handleExtractCharacters() {
    // Cover and back page are titles, not story text: including them would put
    // the book title in front of the first sentence.
    const found = extractCharactersFromStory(
      pages
        .filter((page) => page.kind === "inner")
        .map((page) => page.text)
        .join(""),
    );
    if (!found.length) {
      setCharacterNote("故事里没有找到明确的名字或家人称呼，可以从角色库选择。");
      return;
    }
    const next = mergeDraftCharacters(characters, found);
    if (next.length === characters.length) {
      setCharacterNote("这些角色已经在列表里了。");
      return;
    }
    setCharacterNote(`从故事里找到 ${next.length - characters.length} 个角色。`);
    await persistCharacters(next);
  }

  async function handleRemoveCharacter(characterId: string) {
    await persistCharacters(characters.filter((item) => item.id !== characterId));
    setCharacterNote("");
  }

  async function handleToggleLibrary() {
    if (libraryOpen) {
      setLibraryOpen(false);
      return;
    }
    setLibraryOpen(true);
    if (libraryChoices.length || libraryLoading) return;

    setLibraryLoading(true);
    setLibraryError("");
    try {
      const data = await loadFamilyData(true);
      const choices = (data.characters as LibraryCharacter[]).map((choice) => {
        const path = libraryPhotoPath(choice);
        return { ...choice, photoUrl: path ? data.urls[path] : undefined };
      });
      setLibraryChoices(choices);
    } catch (error) {
      setLibraryError(
        error instanceof Error ? error.message : "角色库读取失败，请稍后再试。",
      );
    } finally {
      setLibraryLoading(false);
    }
  }

  async function handleAddLibraryCharacter(choice: LibraryCharacter) {
    const candidate = createLibraryDraftCharacter(choice);
    const next = mergeDraftCharacters(characters, [candidate]);
    if (next.length === characters.length) {
      setCharacterNote("这个角色已经在列表里了。");
      return;
    }
    setCharacterNote("");
    await persistCharacters(next);
  }

  async function handleTogglePublish() {
    if (publishOpen) {
      setPublishOpen(false);
      return;
    }
    setPublishOpen(true);
    setPublishError("");
    setPublishNote("");
    setOverwriteConfirmed(false);
    if (publishBooks !== null) return;

    const result = await listPublishedBooks();
    if (result.status === "ok") {
      setPublishBooks(result.value);
      setPublishAuth("signed-in");
    } else if (result.status === "signed-out") {
      setPublishAuth("signed-out");
    } else if (result.status === "error") {
      setPublishError(result.message);
    } else {
      setPublishError("绘本列表读取失败。");
    }
  }

  async function handlePublish() {
    if (!draft || publishBusy) return;
    if (publishTarget !== "new" && !overwriteConfirmed) {
      setPublishError("覆盖已有绘本需要先确认。");
      return;
    }

    setPublishBusy(true);
    setPublishError("");
    setPublishNote("");
    const result = await publishDraft({
      draft,
      pages,
      targetBookId: publishTarget === "new" ? undefined : publishTarget,
    });

    if (result.status === "ok") {
      const book = result.value;
      setPublishedBookId(book.id);
      setPublishNote(`《${book.title}》已发布，草稿仍然保留在本机。`);
      setPublishBooks((current) =>
        current
          ? [book, ...current.filter((item) => item.id !== book.id)]
          : [book],
      );
      setPublishTarget("new");
      setOverwriteConfirmed(false);
    } else if (result.status === "signed-out") {
      setPublishAuth("signed-out");
    } else if (result.status === "error") {
      setPublishError(result.message);
    } else {
      setPublishError("发布失败，请稍后再试。");
    }
    setPublishBusy(false);
  }

  if (missing) {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <p className={styles.missing}>
            这个草稿不在这台设备上了。
            <br />
            <Link href="/stories">回到故事列表</Link>
          </p>
        </div>
      </main>
    );
  }

  if (!draft) {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <p className={styles.missing}>正在读取草稿…</p>
        </div>
      </main>
    );
  }

  const revision = currentRevision(draft);
  const cover = pages.find((page) => page.kind === "cover");
  const back = pages.find((page) => page.kind === "back");
  const innerPages = pages.filter((page) => page.kind === "inner");
  const versions = [...draft.revisions].reverse();
  const overwriteTarget =
    publishBooks?.find((book) => book.id === publishTarget) ?? null;

  function renderImage(page: DraftPage) {
    const busy = imageBusyPage === page.page;
    return (
      <div className={styles.imageBlock}>
        {page.imageUrl ? (
          // Draft images are local data URLs, so the Next image optimizer adds nothing.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.pageImage}
            src={page.imageUrl}
            alt={`第 ${page.page} 页插画`}
          />
        ) : null}
        <div className={styles.imageActions}>
          <button
            type="button"
            className={styles.imageButton}
            disabled={imageBusyPage !== null}
            onClick={() => handleGenerateImage(page, innerPages.length)}
          >
            {busy ? "生成中…" : page.imageUrl ? "重新生成插画" : "生成插画"}
          </button>
          {page.imageStatus === "failed" ? <em>上次没有成功</em> : null}
        </div>
      </div>
    );
  }

  const statusText =
    status === "saving"
      ? "保存中…"
      : status === "saved"
        ? "已自动保存"
        : "修改后会自动保存";

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.topbar}>
          <Link href="/stories" className={styles.back}>
            <ArrowLeft aria-hidden="true" />
            故事与草稿
          </Link>
          <span className={styles.status} role="status">
            {statusText} · 第 {revision.revision} 版
          </span>
        </div>

        <input
          className={styles.titleInput}
          value={title}
          maxLength={40}
          aria-label="绘本标题"
          onChange={(event) => setTitle(event.target.value)}
          onBlur={handleRename}
        />
        <p className={styles.meta}>
          {innerPages.length} 页内页 · 共 {pages.length} 页 · 更新于{" "}
          {formatWhen(draft.updatedAt)}
        </p>

        <div className={styles.styleBar} role="group" aria-label="插画风格">
          <span>插画风格</span>
          {ILLUSTRATION_STYLES.map((item) => (
            <button
              key={item.value}
              type="button"
              className={styles.styleOption}
              aria-pressed={style === item.value}
              onClick={() => handleStyleChange(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {imageNote ? (
          <p className={styles.note} role="status">
            {imageNote}
          </p>
        ) : null}

        <section className={styles.section} aria-labelledby="draft-cast">
          <div className={styles.sectionHead}>
            <h2 id="draft-cast">角色</h2>
            <span>只用于这份草稿</span>
          </div>
          <p className={styles.note}>
            角色决定插画里出现谁。可以从故事文字里识别，也可以选择角色库里的家人。
          </p>
          <div className={styles.charActions}>
            <button type="button" className={styles.chipButton} onClick={handleExtractCharacters}>
              从故事提取
            </button>
            <button
              type="button"
              className={styles.chipButton}
              aria-expanded={libraryOpen}
              onClick={handleToggleLibrary}
            >
              从角色库选
            </button>
          </div>

          {libraryOpen ? (
            <div className={styles.libraryPanel}>
              {libraryLoading ? (
                <p className={styles.note}>正在读取角色库…</p>
              ) : libraryError ? (
                <p className={styles.note}>
                  {libraryError}{" "}
                  <Link href="/login?returnTo=%2Fstories">去登录</Link>
                </p>
              ) : libraryChoices.length ? (
                <div className={styles.libraryGrid}>
                  {libraryChoices.map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      className={styles.libraryItem}
                      onClick={() => handleAddLibraryCharacter(choice)}
                    >
                      {choice.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={choice.photoUrl} alt="" />
                      ) : (
                        <span>{choice.display_name.slice(0, 1)}</span>
                      )}
                      <strong>{choice.display_name}</strong>
                      <small>{choice.relationship || "家人"}</small>
                      <Plus aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ) : (
                <p className={styles.note}>
                  角色库还是空的，可以在 <Link href="/family">家庭角色</Link> 里添加。
                </p>
              )}
            </div>
          ) : null}

          {characters.length ? (
            <ul className={styles.castList}>
              {characters.map((character) => (
                <li key={character.id} className={styles.castItem}>
                  <span>
                    <strong>{character.name}</strong>
                    <em>{DRAFT_CHARACTER_ROLE_LABELS[character.role]}</em>
                    <small>
                      {character.source === "library" ? "角色库" : "故事"}
                    </small>
                  </span>
                  <button
                    type="button"
                    className={styles.castRemove}
                    aria-label={`移除角色 ${character.name}`}
                    onClick={() => handleRemoveCharacter(character.id)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.note}>还没有角色。不选也可以先生成插画。</p>
          )}

          {characterNote ? (
            <p className={styles.note} role="status">
              {characterNote}
            </p>
          ) : null}
        </section>

        <section className={styles.section} aria-labelledby="draft-cover">
          <div className={styles.sectionHead}>
            <h2 id="draft-cover">封面</h2>
            <span>独立一页，不计入内页</span>
          </div>
          {cover ? (
            <div className={styles.pageCard}>
              <p>封面文字</p>
              <textarea
                className={styles.pageText}
                value={cover.text}
                onChange={(event) => updatePage(cover.page, event.target.value)}
                aria-label="封面文字"
              />
              {renderImage(cover)}
            </div>
          ) : null}
        </section>

        <section className={styles.section} aria-labelledby="draft-inner">
          <div className={styles.sectionHead}>
            <h2 id="draft-inner">内页</h2>
            <span>每页一段文字</span>
          </div>
          <div className={styles.grid}>
            {innerPages.map((page) => (
              <div key={page.id} className={styles.pageCard}>
                <p>第 {page.page} 页</p>
                <textarea
                  className={styles.pageText}
                  value={page.text}
                  aria-label={`第 ${page.page} 页文字`}
                  onChange={(event) => updatePage(page.page, event.target.value)}
                />
                {renderImage(page)}
              </div>
            ))}
          </div>
        </section>

        <section className={styles.section} aria-labelledby="draft-back">
          <div className={styles.sectionHead}>
            <h2 id="draft-back">尾页</h2>
            <span>独立一页，不计入内页</span>
          </div>
          {back ? (
            <div className={styles.pageCard}>
              <p>尾页文字</p>
              <textarea
                className={styles.pageText}
                value={back.text}
                onChange={(event) => updatePage(back.page, event.target.value)}
                aria-label="尾页文字"
              />
              {renderImage(back)}
            </div>
          ) : null}
        </section>

        <section className={styles.section} aria-labelledby="draft-publish">
          <div className={styles.sectionHead}>
            <h2 id="draft-publish">发布</h2>
            <span>发布后成为只读绘本</span>
          </div>
          <p className={styles.note}>
            发布会把当前这一版冻结成绘本书：文字、角色和已经生成的插画都会固定下来。之后再改草稿，不会影响已发布的绘本。
          </p>
          <div className={styles.publishActions}>
            <button
              type="button"
              className={styles.primaryButton}
              aria-expanded={publishOpen}
              onClick={handleTogglePublish}
            >
              {publishOpen ? "收起发布" : "发布绘本"}
            </button>
            <Link href="/books" className={styles.textLink}>
              已发布绘本
            </Link>
          </div>

          {publishOpen ? (
            <div className={styles.publishPanel}>
              {publishAuth === "signed-out" ? (
                <p className={styles.note}>
                  发布需要登录，草稿仍然只保存在本机。{" "}
                  <Link
                    href={`/login?returnTo=${encodeURIComponent(`/drafts/${draftId}`)}`}
                  >
                    去登录
                  </Link>
                </p>
              ) : publishBooks === null && !publishError ? (
                <p className={styles.note}>正在读取已发布绘本…</p>
              ) : (
                <>
                  <fieldset className={styles.publishTargets}>
                    <legend>发布到哪里</legend>
                    <label>
                      <input
                        type="radio"
                        name="publish-target"
                        checked={publishTarget === "new"}
                        onChange={() => {
                          setPublishTarget("new");
                          setOverwriteConfirmed(false);
                          setPublishError("");
                        }}
                      />
                      <span>新的绘本</span>
                      <small>保留现有绘本，另外生成一本</small>
                    </label>
                    {publishBooks?.map((book) => (
                      <label key={book.id}>
                        <input
                          type="radio"
                          name="publish-target"
                          checked={publishTarget === book.id}
                          onChange={() => {
                            setPublishTarget(book.id);
                            setOverwriteConfirmed(false);
                            setPublishError("");
                          }}
                        />
                        <span>覆盖《{book.title}》</span>
                        <small>更新于 {formatWhen(book.updatedAt)}</small>
                      </label>
                    ))}
                  </fieldset>

                  {overwriteTarget ? (
                    <label className={styles.overwriteConfirm}>
                      <input
                        type="checkbox"
                        checked={overwriteConfirmed}
                        onChange={(event) => {
                          setOverwriteConfirmed(event.target.checked);
                          setPublishError("");
                        }}
                      />
                      <span>
                        我知道这会替换《{overwriteTarget.title}》现在的页面，原绘本不能恢复。
                      </span>
                    </label>
                  ) : null}

                  <div className={styles.publishActions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={
                        publishBusy ||
                        (publishTarget !== "new" && !overwriteConfirmed)
                      }
                      onClick={handlePublish}
                    >
                      {publishBusy
                        ? "发布中…"
                        : publishTarget === "new"
                          ? "发布为新绘本"
                          : "覆盖并发布"}
                    </button>
                  </div>
                </>
              )}

              {publishError ? (
                <p className={styles.error} role="alert">
                  {publishError}
                </p>
              ) : null}
              {publishNote ? (
                <p className={styles.note} role="status">
                  {publishNote}{" "}
                  {publishedBookId ? (
                    <Link href={`/books/${publishedBookId}`}>打开绘本</Link>
                  ) : null}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className={styles.section}>
          <details className={styles.versions}>
            <summary>版本记录 · 共 {draft.revisions.length} 版</summary>
            <ul className={styles.versionList}>
              {versions.map((item) => {
                const isCurrent = item.revision === revision.revision;
                return (
                  <li key={item.revision} className={styles.versionItem}>
                    <span>
                      <strong>第 {item.revision} 版</strong> · {item.pageCount} 页内页 ·{" "}
                      {formatWhen(item.createdAt)}
                    </span>
                    {isCurrent ? (
                      <span className={styles.current}>当前</span>
                    ) : (
                      <button type="button" onClick={() => handleRestore(item.revision)}>
                        回到这一版
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className={styles.note}>
              回到旧版本不会覆盖历史：它会把那一版复制成新的当前版本，你可以随时再翻回来。
            </p>
          </details>
          {note ? <p className={styles.note}>{note}</p> : null}
        </section>
      </div>
    </main>
  );
}
