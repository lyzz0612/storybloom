import Image from "next/image";
import type { CSSProperties } from "react";
import { BOOK_FONT_STACKS, getBookTheme, type BookThemeId, type BookThemeTokens } from "@/lib/book-layout";
import styles from "./PageFrame.module.css";

export type PageFrameVariant = "cover" | "inner" | "back" | "blank";

export type PageFrameProps = {
  variant: PageFrameVariant;
  theme: BookThemeTokens | BookThemeId;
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
  theme,
  title = "",
  summary = "",
  text = "",
  isbn = "",
  imageUrl,
  imageAlt = "",
  onImageError,
}: PageFrameProps) {
  const tokens = typeof theme === "string" ? getBookTheme(theme) : theme;
  const style = {
    "--page-paper": tokens.paper,
    "--page-ink": tokens.ink,
    "--page-accent": tokens.accent,
    "--page-font": BOOK_FONT_STACKS[tokens.font],
  } as CSSProperties;

  if (variant === "blank") {
    return <div className={styles.shell} style={style}>
      <div className={`${styles.page} ${styles.blank}`} role="img" aria-label="空白页" />
    </div>;
  }

  if (variant === "cover") {
    return <div className={styles.shell} style={style}>
      <article className={`${styles.page} ${styles.cover}`} aria-label={title ? `封面：${title}` : "封面"}>
        <div className={styles.coverArt}>
          {imageUrl ? (
            <Image src={imageUrl} alt={imageAlt || "封面插画"} fill unoptimized sizes="100vw" onError={onImageError} />
          ) : (
            <span className={styles.placeholder}>暂无封面插画</span>
          )}
        </div>
        <div className={styles.coverShade} aria-hidden="true" />
        <div className={styles.coverCaption}>
          {title && <h2>{title}</h2>}
          {summary && <p>{summary}</p>}
          <span className={styles.brand}>StoryBloom</span>
        </div>
      </article>
    </div>;
  }

  if (variant === "back") {
    return <div className={styles.shell} style={style}>
      <article className={`${styles.page} ${styles.back}`} aria-label="封底">
        <div className={styles.backInner}>
          <div className={styles.backArt}>
            {imageUrl ? (
              <Image src={imageUrl} alt={imageAlt || "封底插画"} fill unoptimized sizes="50vw" onError={onImageError} />
            ) : null}
          </div>
          {text && <p className={styles.backText}>{text}</p>}
          <div className={styles.backFoot}>
            <div className={styles.backMeta}>
              <span className={styles.brandInline}>StoryBloom</span>
              <span>家庭自制绘本</span>
            </div>
            {isbn && (
              <div className={styles.isbnBox}>
                <span className={styles.isbnBars} aria-hidden="true" />
                <span className={styles.isbnText}>{isbn}</span>
              </div>
            )}
          </div>
        </div>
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
