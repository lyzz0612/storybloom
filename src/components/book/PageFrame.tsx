import Image from "next/image";
import type { CSSProperties } from "react";
import {
  bookElementCss,
  bookFrameCssVars,
  bookPageBaseElements,
  type BookLabel,
  type BookPageElementId,
  type BookPageElements,
  type BookStyleTokens,
} from "@/lib/book-layout";
import styles from "./PageFrame.module.css";

export type PageFrameVariant = "cover" | "inner" | "back" | "blank";

export type PageFrameProps = {
  variant: PageFrameVariant;
  /** Resolved page style tokens (draft resolves the preset; a book uses its snapshot). */
  tokens: BookStyleTokens;
  /** Resolved per-element text geometry; absent falls back to the token defaults. */
  elements?: BookPageElements;
  /** Cover / back-cover label; an empty string hides that line. */
  label?: BookLabel;
  title?: string;
  summary?: string;
  text?: string;
  isbn?: string;
  imageUrl?: string;
  imageAlt?: string;
  onImageError?: () => void;
};

/**
 * The one page renderer shared by the draft canvas, draft preview and reader.
 * It draws the A5 geometry defined in book-layout.ts; the PDF export reproduces
 * the same geometry with sharp/SVG instead of this React component.
 *
 * The wrapper owns the container query so `cqw` resolves against the page width
 * for the page element itself as well (padding, font sizes, image slot).
 */
export default function PageFrame({
  variant,
  tokens,
  elements,
  label,
  title = "",
  summary = "",
  text = "",
  isbn = "",
  imageUrl,
  imageAlt = "",
  onImageError,
}: PageFrameProps) {
  const style = bookFrameCssVars(tokens) as CSSProperties;
  const brand = label?.text?.trim() ?? "";
  const note = label?.note?.trim() ?? "";
  const pageElements = elements ?? bookPageBaseElements(tokens);

  /** One absolutely placed text element; its anchor matches the PDF export. */
  function pageText(id: BookPageElementId, fallback: string) {
    const element = pageElements[id];
    const value = (element.text ?? fallback).trim();
    if (!value) return null;
    return <div key={id} className={styles.pageText} style={bookElementCss(id, element)}>{value}</div>;
  }

  if (variant === "blank") {
    return <div className={styles.shell} style={style}>
      <div className={`${styles.page} ${styles.blank}`} role="img" aria-label="空白页" />
    </div>;
  }

  if (variant === "cover") {
    return <div className={styles.shell} style={style}>
      <article className={`${styles.page} ${styles.cover}`} aria-label={title ? `封面：${title}` : "封面"}>
        <div className={`${styles.pageArt} ${styles.coverArt}`}>
          {imageUrl ? (
            <Image src={imageUrl} alt={imageAlt || "封面插画"} fill unoptimized sizes="100vw" onError={onImageError} />
          ) : (
            <span className={styles.placeholder}>暂无封面插画</span>
          )}
        </div>
        <div className={styles.coverShade} aria-hidden="true" />
        {pageText("coverTitle", title)}
        {pageText("coverSummary", summary)}
        {pageText("coverLabel", brand)}
      </article>
    </div>;
  }

  if (variant === "back") {
    return <div className={styles.shell} style={style}>
      <article className={`${styles.page} ${styles.back}`} aria-label="封底">
        <div className={`${styles.pageArt} ${styles.backArt}`}>
          {imageUrl ? (
            <Image src={imageUrl} alt={imageAlt || "封底插画"} fill unoptimized sizes="100vw" onError={onImageError} />
          ) : null}
        </div>
        <div className={styles.backShade} aria-hidden="true" />
        {pageText("backText", text)}
        {pageText("backLabel", brand)}
        {pageText("backNote", note)}
        <div className={styles.backRule} aria-hidden="true" />
        {isbn && (
          <div className={styles.isbnBox}>
            <span className={styles.isbnBars} aria-hidden="true" />
            <span className={styles.isbnText}>{isbn}</span>
          </div>
        )}
      </article>
    </div>;
  }

  return <div className={styles.shell} style={style}>
    <article className={`${styles.page} ${styles.inner}`} aria-label={text ? `页面：${text.slice(0, 20)}` : "页面"}>
      <div className={styles.imageArea}>
        {imageUrl ? (
          <Image src={imageUrl} alt={imageAlt || "页面插画"} fill unoptimized sizes="100vw" onError={onImageError} />
        ) : (
          <span className={styles.placeholder}>插画尚未生成</span>
        )}
      </div>
      <div className={styles.textZone}>
        {text && <p>{text}</p>}
      </div>
    </article>
  </div>;
}
