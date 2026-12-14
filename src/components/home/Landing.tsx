"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, CaretLeft, CaretRight, Headphones, X } from "@phosphor-icons/react";
import { SAMPLE_BOOKS } from "@/lib/sample-books";
import type { SiteLocale } from "@/lib/seo";
import styles from "./Landing.module.css";

const gifts = [
  ["summer-pocket", "把夏天装进口袋", "A Pocketful of Summer"],
  ["joy-day", "今天，快乐最大", "A Day of Little Joys"],
  ["birthday-star", "你是今天的小星星", "A Little Star Today"],
];

type Sample = typeof SAMPLE_BOOKS[number];

function SampleReader({ book, en, onClose }: { book: Sample; en: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const page = book.pages[index];
  const title = en ? book.sampleMeta.enTitle : book.coverTitle;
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
      <Image src={page.imageUrl!} width={800} height={800} alt={en ? page.enText : page.zhText} priority />
      <div aria-live="polite">
        <p>{en ? page.enText : page.zhText}</p>
        <small lang={en ? "zh-CN" : "en"}>{en ? page.zhText : page.enText}</small>
        <div className={styles.turn}>
          <button aria-label={en ? "Previous page" : "上一页"} disabled={!index} onClick={() => setIndex(index - 1)}><CaretLeft /></button>
          {index + 1} / {book.pages.length}
          <button aria-label={en ? "Next page" : "下一页"} disabled={index === book.pages.length - 1} onClick={() => setIndex(index + 1)}><CaretRight /></button>
        </div>
      </div>
    </div>
    <footer><span><Headphones />{en ? "Full story in Mandarin" : "中文朗读 · 全书"}</span>
      <audio controls preload="none" src={book.narrationAudio?.url} aria-label={en ? "Mandarin narration" : "全书朗读"} />
    </footer>
  </dialog>;
}

export default function Landing({ locale }: { locale: SiteLocale }) {
  const en = locale === "en";
  const [reading, setReading] = useState<Sample | null>(null);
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
          <h2>{en ? "Open a book and listen" : "先翻一本，听听看"}</h2>
          <div className={styles.books}>{SAMPLE_BOOKS.map(book => <button key={book.storyId} onClick={() => setReading(book)}>
            <Image src={book.pages[0].imageUrl!} width={480} height={480} alt="" priority />
            <strong>{en ? book.sampleMeta.enTitle : book.coverTitle}</strong>
            <small>{en ? `Ages ${book.input.ageGroup}` : book.sampleMeta.ageLabel}</small>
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
    {reading && <SampleReader book={reading} en={en} onClose={() => setReading(null)} />}
  </main>;
}
