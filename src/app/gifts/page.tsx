import Image from "next/image";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { illustratedGifts } from "@/components/gifts/illustrated-gifts";
import styles from "./page.module.css";

export const metadata = pageMetadata({
  path: "/gifts",
  title: "儿童礼物绘本 | 幼儿园毕业、六一与生日礼物 - StoryBloom",
  description: "探索可以翻阅、赠送与珍藏的儿童礼物绘本：幼儿园毕业纪念、六一礼物、生日礼物、城市汽车与经典故事。",
  image: "/gift-books/summer-pocket/cover.webp",
});

const books = [
  {
    id: "summer-pocket",
    title: "把夏天装进口袋",
    theme: "毕业纪念",
    detail: "10 页 · 图文一体",
    description: "把第一次勇敢、最好的朋友和舍不得的告别，留成一份毕业礼物。",
    image: "/gift-books/summer-pocket/cover.webp",
  },
  ...illustratedGifts.map((book) => ({
    id: book.slug,
    title: book.title,
    theme: book.theme,
    detail: "10 页 · 图文一体",
    description: book.description.replaceAll("\n", ""),
    image: `/gift-books/${book.slug}/cover.webp`,
  })),
];

export default function Gifts() {
  return (
    <div data-gift-module>
      <main className={styles.page}>
        <nav className={styles.nav} aria-label="精品绘本导航">
          <Link href="/" className={styles.brand}>STORYBLOOM <span>精品绘本</span></Link>
          <Link href="/custom">绘本定制 ↗</Link>
        </nav>
        <header className={styles.header}>
          <p>STORIES WORTH KEEPING</p>
          <h1>每一本，都值得珍藏。</h1>
          <span>翻开一个故事，送出一份心意。</span>
        </header>
        <section aria-labelledby="gift-collection-title">
          <div className={styles.collectionHeading}><h2 id="gift-collection-title">全部精品绘本</h2><span>{books.length} 本作品</span></div>
          <div className={styles.grid}>
            {books.map((book) => (
              <article key={book.id} className={styles.card}>
                <Link href={`/gifts/${book.id}`} className={styles.bookLink} aria-label={`打开绘本《${book.title}》`}>
                  <div className={styles.coverStage}>
                    <div className={styles.cover}>
                      <Image src={book.image} alt={`${book.title}封面`} width={1086} height={1448} sizes="(max-width: 720px) 40vw, 240px" />
                    </div>
                  </div>
                  <div className={styles.copy}>
                    <span className={styles.theme}>{book.theme}</span>
                    <h3>{book.title}</h3>
                    <span className={styles.detail}>{book.detail}</span>
                    <p>{book.description}</p>
                    <span className={styles.read}>打开绘本 <span aria-hidden="true">↗</span></span>
                  </div>
                </Link>
              </article>
            ))}
          </div>
        </section>
        <section className={styles.custom} aria-labelledby="gift-custom-title">
          <div><h2 id="gift-custom-title">定制属于你的绘本</h2><p>把名字、共同经历和祝福，写进下一本值得珍藏的故事。</p></div>
          <Link href="/custom">了解绘本定制 ↗</Link>
        </section>
        <footer className={styles.footer}><span>STORYBLOOM · 让心意，有一本书的模样。</span><Link href="/privacy">隐私与数据</Link></footer>
      </main>
    </div>
  );
}
