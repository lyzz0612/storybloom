import Image from "next/image";
import Link from "next/link";
import styles from "./HomeGiftShowcase.module.css";

export default function HomeGiftShowcase({ locale }: { locale: "zh" | "en" }) {
  const zh = locale === "zh";
  return (
    <section className={styles.showcase} aria-labelledby="home-gifts-title">
      <div className={styles.copy}>
        <p className={styles.eyebrow}>{zh ? "精品礼物绘本" : "KEEPSAKE PICTURE BOOKS"}</p>
        <h2 id="home-gifts-title">{zh ? "把心意，送成一本绘本。" : "Give a story worth keeping."}</h2>
        <p className={styles.description}>{zh ? "毕业纪念、成长收藏，翻开一份可以珍藏的礼物。" : "A keepsake story for graduation, birthdays and growing up."}</p>
        <div className={styles.actions}>
          <Link className={styles.primary} href="/gifts">{zh ? "去看看" : "Explore"} <span aria-hidden="true">→</span></Link>
          <Link className={styles.secondary} href="/custom">{zh ? "了解定制" : "Custom books"} <span aria-hidden="true">↗</span></Link>
        </div>
      </div>
      <div className={styles.books}>
        <Link className={styles.book} href="/gifts/summer-pocket" aria-label={zh ? "阅读精品绘本《把夏天装进口袋》" : "Read A Pocketful of Summer"}>
          <div className={styles.cover}><Image src="/gift-books/summer-pocket/cover.webp" alt={zh ? "把夏天装进口袋封面" : "A Pocketful of Summer cover"} width={1086} height={1448} sizes="(max-width: 640px) 40vw, 240px" /></div>
          <span className={styles.category}>{zh ? "毕业纪念 · 10 页" : "Graduation · 10 pages"}</span>
          <strong>{zh ? "把夏天装进口袋" : "A Pocketful of Summer"}</strong>
        </Link>
        <Link className={styles.book} href="/gifts/birthday-star" aria-label={zh ? "阅读精品绘本《你是今天的小星星》" : "Read A Little Star Today"}>
          <div className={styles.cover}><Image src="/gift-books/birthday-star/cover.webp" alt={zh ? "你是今天的小星星封面" : "A Little Star Today cover"} width={1086} height={1448} sizes="(max-width: 640px) 40vw, 240px" /></div>
          <span className={styles.category}>{zh ? "生日礼物 · 10 页" : "Birthday · 10 pages"}</span>
          <strong>{zh ? "你是今天的小星星" : "A Little Star Today"}</strong>
        </Link>
      </div>
    </section>
  );
}
