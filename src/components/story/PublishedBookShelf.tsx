"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpen } from "@phosphor-icons/react";
import { listPublishedBooks, type BookResult } from "@/lib/books/client-books";
import type { PublishedBook } from "@/lib/books/book-model";
import styles from "./PublishedBookShelf.module.css";

function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export default function PublishedBookShelf() {
  const [result, setResult] = useState<BookResult<PublishedBook[]> | null>(null);

  useEffect(() => {
    let cancelled = false;
    listPublishedBooks().then((next) => {
      if (!cancelled) setResult(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <div>
            <p className={styles.kicker}>绘本</p>
            <h1 className={styles.title}>已发布绘本</h1>
            <p className={styles.subtitle}>
              发布后绘本就冻结了，可以随时回来读；想改内容，就从绘本生成一份新草稿。
            </p>
          </div>
          <Link href="/stories" className={styles.ghost}>
            故事与草稿
            <ArrowRight aria-hidden="true" />
          </Link>
        </header>

        {!result ? <p className={styles.notice}>正在读取绘本…</p> : null}

        {result?.status === "signed-out" ? (
          <p className={styles.notice}>
            登录后才能查看已发布的绘本。
            <br />
            <Link href={`/login?returnTo=${encodeURIComponent("/books")}`}>
              去登录
            </Link>
          </p>
        ) : null}

        {result?.status === "error" ? (
          <p className={styles.notice} role="alert">
            {result.message}
          </p>
        ) : null}

        {result?.status === "ok" && result.value.length === 0 ? (
          <div className={styles.empty}>
            <BookOpen aria-hidden="true" />
            <strong>还没有发布过绘本</strong>
            <p>在本机草稿里准备好封面、内页和尾页后，点「发布绘本」就会出现在这里。</p>
            <Link href="/stories" className={styles.primary}>
              去准备一本
            </Link>
          </div>
        ) : null}

        {result?.status === "ok" && result.value.length > 0 ? (
          <div className={styles.grid}>
            {result.value.map((book) => {
              const cover = book.pages.find((page) => page.kind === "cover");
              return (
                <Link key={book.id} href={`/books/${book.id}`} className={styles.card}>
                  <span className={styles.cover}>
                    {cover?.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={cover.imageUrl} alt={`《${book.title}》封面`} loading="lazy" />
                    ) : (
                      <span className={styles.coverPlaceholder} aria-hidden="true">
                        {book.title.slice(0, 1)}
                      </span>
                    )}
                  </span>
                  <span className={styles.cardBody}>
                    <strong>{book.title}</strong>
                    <small>
                      {book.pageCount} 页内页 · 发布于 {formatWhen(book.createdAt)}
                    </small>
                  </span>
                </Link>
              );
            })}
          </div>
        ) : null}
      </div>
    </main>
  );
}
