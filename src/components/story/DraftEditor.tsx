"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { describeStoryboardPage } from "@/lib/storyboard-split";
import {
  currentRevision,
  getDraft,
  renameDraft,
  restoreRevision,
  saveDraftPages,
  type DraftPage,
  type StoryDraft,
} from "@/lib/story-drafts";
import styles from "./DraftEditor.module.css";

type SaveStatus = "idle" | "saving" | "saved";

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
