"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, CaretLeft, CaretRight, Headphones, X } from "@phosphor-icons/react";
import { SAMPLE_BOOKS } from "@/lib/sample-books";
import type { PublicBookPreview } from "@/lib/books/book-model";
import type { SiteLocale } from "@/lib/seo";
import styles from "./Landing.module.css";

const gifts = [
  ["summer-pocket", "把夏天装进口袋", "A Pocketful of Summer"],
  ["joy-day", "今天，快乐最大", "A Day of Little Joys"],
  ["birthday-star", "你是今天的小星星", "A Little Star Today"],
];

type Sample = typeof SAMPLE_BOOKS[number];

type ShelfPage = { text: string; translation?: string; imageUrl?: string };
type ShelfBook = {
  id: string;
  title: string;
  englishTitle?: string;
  meta: string;
  /** Category of a family-shared book; absent for built-in samples. */
  category?: string;
  cover?: string;
  pages: ShelfPage[];
  audioUrl?: string;
};

function sampleShelf(book: Sample): ShelfBook {
  return {
    id: book.storyId,
    title: book.coverTitle,
    englishTitle: book.sampleMeta.enTitle,
    meta: book.sampleMeta.ageLabel,
    cover: book.pages[0].imageUrl,
    pages: book.pages.map(page => ({
      text: page.zhText,
      translation: page.enText,
      imageUrl: page.imageUrl,
    })),
    audioUrl: book.narrationAudio?.url,
  };
}

function publicShelf(book: PublicBookPreview, en: boolean): ShelfBook {
  return {
    id: book.id,
    title: book.title,
    meta: en ? `${book.pageCount} pages · Shared by a family` : `${book.pageCount} 页 · 家庭公开绘本`,
    ...(book.category ? { category: book.category } : {}),
    cover: book.pages.find(page => page.kind === "cover")?.imageUrl
      ?? book.pages.find(page => page.imageUrl)?.imageUrl,
    pages: book.pages.map(page => ({ text: page.text, imageUrl: page.imageUrl })),
  };
}

function ShelfReader({ book, en, onClose }: { book: ShelfBook; en: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const page = book.pages[index];
  const title = en && book.englishTitle ? book.englishTitle : book.title;
  useEffect(() => {
    const node = ref.current!;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog className={styles.reader} ref={ref} aria-label={title}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      if (event.target instanceof HTMLAudioElement) return;
      if (event.key === "ArrowLeft") setIndex(i => Math.max(0, i - 1));
      if (event.key === "ArrowRight") setIndex(i => Math.min(book.pages.length - 1, i + 1));
    }}>
    <header><strong>{title}</strong><button onClick={onClose} aria-label={en ? "Close" : "关闭"}><X /></button></header>
    <div className={styles.spread}>
      {page.imageUrl
        ? <Image src={page.imageUrl} width={800} height={800} alt={en && page.translation ? page.translation : page.text} priority />
        : <div className={styles.noImage} role="img" aria-label={en ? "No illustration on this page" : "此页没有插画"}><BookOpen weight="duotone" /></div>}
      <div aria-live="polite">
        <p>{en && page.translation ? page.translation : page.text}</p>
        {page.translation && <small lang={en ? "zh-CN" : "en"}>{en ? page.text : page.translation}</small>}
        <div className={styles.turn}>
          <button aria-label={en ? "Previous page" : "上一页"} disabled={!index} onClick={() => setIndex(index - 1)}><CaretLeft /></button>
          {index + 1} / {book.pages.length}
          <button aria-label={en ? "Next page" : "下一页"} disabled={index === book.pages.length - 1} onClick={() => setIndex(index + 1)}><CaretRight /></button>
        </div>
      </div>
    </div>
    {book.audioUrl && <footer><span><Headphones />{en ? "Full story in Mandarin" : "中文朗读 · 全书"}</span>
      <audio controls preload="none" src={book.audioUrl} aria-label={en ? "Mandarin narration" : "全书朗读"} />
    </footer>}
  </dialog>;
}

export default function Landing({ locale, publicBooks }: { locale: SiteLocale; publicBooks: PublicBookPreview[] }) {
  const en = locale === "en";
  const [reading, setReading] = useState<ShelfBook | null>(null);
  // A family sharing a book replaces the built-in samples, which are only a fallback.
  const shelf = publicBooks.length
    ? publicBooks.map(book => publicShelf(book, en))
    : SAMPLE_BOOKS.map(sampleShelf);
  return <main className={styles.page} lang={en ? "en" : "zh-CN"}>
    <div className={styles.wrap}>
      <header className={styles.top}>
        <strong><BookOpen weight="duotone" />StoryBloom</strong>
        <Link href={en ? "/" : "/en"} hrefLang={en ? "zh-CN" : "en"}>{en ? "中文" : "English"}</Link>
      </header>
      <section className={styles.hero}>
        <div>
          <span className={styles.label}>{en ? "Family story studio" : "家庭绘本创作室"}</span>
          <h1>{en ? "Little moments," : "把小小的日常，"}<br />{en ? "bound in a book." : "装进一本书。"}</h1>
          <p>{en ? "Write a story of your own or start with a memory. Illustrate each page, then read it together." : "记下孩子今天说的一句话，或写一个天马行空的故事。给每一页配上画，睡前一起翻开。"}</p>
          <Link className={styles.primary} href="/create">{en ? "Start creating" : "开始创作"} <ArrowRight /></Link>
        </div>
        <section className={styles.shelf} aria-label={en ? "Sample books" : "示例绘本"}>
          <h2>{publicBooks.length
            ? (en ? "Read a shared book" : "家庭公开的绘本")
            : (en ? "Open a book and listen" : "先翻一本，听听看")}</h2>
          <div className={styles.books}>{shelf.map(book => <button key={book.id} onClick={() => setReading(book)}>
            {book.cover
              ? <Image src={book.cover} width={480} height={480} alt="" priority />
              : <span className={styles.emptyCover}><BookOpen weight="duotone" /></span>}
            {book.category && <span className={styles.category}>{book.category}</span>}
            <strong>{en && book.englishTitle ? book.englishTitle : book.title}</strong>
            <small>{book.meta}</small>
          </button>)}</div>
        </section>
      </section>
      <section className={styles.keepsakes}>
        <h2><Link href="/gifts">{en ? "Keepsake books" : "礼物绘本"} <ArrowRight /></Link></h2>
        {gifts.map(([slug, zhTitle, enTitle]) => <Link key={slug} href={`/gifts/${slug}`}>
          <Image src={`/gift-books/${slug}/cover.webp`} width={72} height={96} alt="" />
          {en ? enTitle : zhTitle}
        </Link>)}
      </section>
      <footer className={styles.links}>
        <Link href={en ? "/en/about" : "/about"}>{en ? "About" : "关于"}</Link>
        <Link href="/privacy">{en ? "Privacy" : "隐私与数据"}</Link>
        <Link href="/child-family-data">{en ? "Family data" : "儿童与家庭数据"}</Link>
        <Link href="/install">{en ? "Install" : "添加到主屏幕"}</Link>
        <Link href="/admin" prefetch={false}>{en ? "Admin sign in" : "管理员登录"}</Link>
      </footer>
    </div>
    {reading && <ShelfReader book={reading} en={en} onClose={() => setReading(null)} />}
  </main>;
}
