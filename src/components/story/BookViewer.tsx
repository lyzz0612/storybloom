"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  DownloadSimple,
  FilePdf,
  PencilSimple,
} from "@phosphor-icons/react";
import {
  createDraftFromBook,
  fetchPublishedBook,
  type BookResult,
} from "@/lib/books/client-books";
import type { PublishedBook } from "@/lib/books/book-model";
import styles from "./BookViewer.module.css";

function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export default function BookViewer({ bookId }: { bookId: string }) {
  const router = useRouter();
  const [result, setResult] = useState<BookResult<PublishedBook> | null>(null);
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchPublishedBook(bookId).then((next) => {
      if (!cancelled) setResult(next);
    });
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  async function handleEdit(book: PublishedBook) {
    if (editing) return;
    setEditing(true);
    setEditError("");
    try {
      const draft = await createDraftFromBook(book);
      router.push(`/drafts/${draft.id}`);
    } catch {
      setEditError("没有创建成功，请检查浏览器是否允许本机存储。");
      setEditing(false);
    }
  }

  if (!result) {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <p className={styles.notice}>正在打开绘本…</p>
        </div>
      </main>
    );
  }

  if (result.status === "signed-out") {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <p className={styles.notice}>
            登录后才能阅读已发布的绘本。
            <br />
            <Link href={`/login?returnTo=${encodeURIComponent(`/books/${bookId}`)}`}>
              去登录
            </Link>
          </p>
        </div>
      </main>
    );
  }

  if (result.status === "missing") {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <p className={styles.notice}>
            没有找到这本绘本，它可能已经被删除。
            <br />
            <Link href="/books">回到已发布绘本</Link>
          </p>
        </div>
      </main>
    );
  }

  if (result.status === "error") {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <p className={styles.notice}>
            {result.message}
            <br />
            <Link href="/books">回到已发布绘本</Link>
          </p>
        </div>
      </main>
    );
  }

  const book = result.value;
  const cover = book.pages.find((page) => page.kind === "cover");
  const back = book.pages.find((page) => page.kind === "back");
  const inner = book.pages.filter((page) => page.kind === "inner");

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.topbar}>
          <Link href="/books" className={styles.back}>
            <ArrowLeft aria-hidden="true" />
            已发布绘本
          </Link>
          <span className={styles.badge}>已发布 · 只读</span>
        </div>

        <header className={styles.cover}>
          <div className={styles.coverArt}>
            {cover?.imageUrl ? (
              // Published images are served by the authenticated media route.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cover.imageUrl} alt={`《${book.title}》封面`} />
            ) : (
              <div className={styles.coverPlaceholder} aria-hidden="true">
                {book.title.slice(0, 1)}
              </div>
            )}
          </div>
          <div className={styles.coverCopy}>
            <p className={styles.kicker}>StoryBloom 家庭绘本</p>
            <h1>{book.title}</h1>
            {cover?.text && cover.text.trim() !== book.title ? (
              <p className={styles.coverText}>{cover.text}</p>
            ) : null}
            <p className={styles.meta}>
              {book.pageCount} 页内页 · 共 {book.pages.length} 页 · 发布于{" "}
              {formatWhen(book.createdAt)}
            </p>
            {book.characters.length ? (
              <p className={styles.cast}>
                角色：
                {book.characters.map((character) => character.name).join("、")}
              </p>
            ) : null}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={editing}
                onClick={() => handleEdit(book)}
              >
                <PencilSimple aria-hidden="true" />
                {editing ? "正在创建草稿…" : "编辑这本书"}
              </button>
              <a
                href={`/api/books/${book.id}/pdf`}
                className={styles.secondaryButton}
                download
              >
                <FilePdf aria-hidden="true" />
                导出 PDF
              </a>
              <a
                href={`/api/books/${book.id}/export`}
                className={styles.secondaryButton}
                download
              >
                <DownloadSimple aria-hidden="true" />
                导出绘本（ZIP）
              </a>
              <Link href="/stories" className={styles.secondaryButton}>
                回到故事与草稿
              </Link>
            </div>
            <p className={styles.note}>
              已发布的绘本是冻结的。点击「编辑这本书」会把它的文字、角色和插画复制成一份新的本机草稿，发布前不会改动这本书。
            </p>
            {editError ? (
              <p className={styles.error} role="alert">
                {editError}
              </p>
            ) : null}
          </div>
        </header>

        <section className={styles.pages} aria-label="绘本内页">
          {inner.map((page) => (
            <article key={page.page} className={styles.pageCard}>
              <div className={styles.pageArt}>
                {page.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={page.imageUrl}
                    alt={`第 ${page.page} 页插画`}
                    loading="lazy"
                  />
                ) : (
                  <span className={styles.pagePlaceholder} aria-hidden="true">
                    {page.page}
                  </span>
                )}
              </div>
              <div className={styles.pageCopy}>
                <span className={styles.pageNumber}>第 {page.page} 页</span>
                <p>{page.text}</p>
              </div>
            </article>
          ))}
        </section>

        {back ? (
          <section className={styles.backPage} aria-label="尾页">
            <div className={styles.backArt}>
              {back.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={back.imageUrl} alt="尾页插画" loading="lazy" />
              ) : null}
            </div>
            {back.text ? <p>{back.text}</p> : null}
          </section>
        ) : null}
      </div>
    </main>
  );
}
