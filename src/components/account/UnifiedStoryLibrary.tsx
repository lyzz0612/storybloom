"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { useAccountSync } from "@/components/sync/AccountSyncProvider";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import { openAccountStory } from "@/lib/sync/open-account-story";
import type { SavedStory } from "@/lib/repositories/story-repository";
import styles from "./StoryCollection.module.css";

export default function UnifiedStoryLibrary() {
  const { session, loading: authLoading } = useAuth();
  const sync = useAccountSync();
  const [local, setLocal] = useState<SavedStory[]>([]);
  const [localLoading, setLocalLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<SavedStory | null>(null);
  const [title, setTitle] = useState("");
  useEffect(() => {
    if (session || authLoading) return;
    let active = true;
    const load = () => {void localStoryRepository.list().then(rows=>{if(active)setLocal(rows);}).catch(()=>{if(active)setError("本机作品暂时未能读取，请稍后重试。");}).finally(()=>{if(active)setLocalLoading(false);});};
    load(); window.addEventListener("focus",load);
    return ()=>{active=false;window.removeEventListener("focus",load);};
  }, [session,authLoading]);
  const records = session ? sync.stories : local;
  const loading = authLoading || (session ? sync.loading : localLoading);
  const visible = records.filter(story => (filter === "all" || (filter === "complete" ? story.status === "complete" : story.status !== "complete")) && story.result.coverTitle.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((a,b)=> b.updatedAt.localeCompare(a.updatedAt));
  async function act(story: SavedStory, action: "open" | "rename" | "delete") {
    if (busy) return;
    if (action === "rename" && !title.trim()) return;
    if (action === "delete" && !window.confirm(`删除《${story.result.coverTitle}》？${session ? "所有设备上都会移除，" : ""}相关分享将撤销。`)) return;
    setBusy(story.clientStoryId); setError("");
    try {
      if (action === "open") {
        if (session && story.id !== story.clientStoryId) {
          await openAccountStory(story.result, session.user.id, story.id);
        } else {
          window.location.href = `/?book=${encodeURIComponent(story.result.storyId)}`;
        }
        return;
      }
      const operation = async () => {
        if (session) {
          // Server shelf: rename/delete by the server row id.
          const response = await fetch(`/api/stories/${encodeURIComponent(story.id)}`, action === "rename"
            ? { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: title.trim() }) }
            : { method: "DELETE", credentials: "same-origin" });
          if (!response.ok && response.status !== 404) throw new Error("server-story-update-failed");
          if (action === "delete") await localStoryRepository.remove(story.clientStoryId).catch(() => undefined);
          return;
        }
        if (action === "rename") {
          await localStoryRepository.update(story.clientStoryId, { title: title.trim() });
          return;
        }
        await localStoryRepository.remove(story.clientStoryId);
      };
      if (session) await sync.mutate(operation);
      else { await operation(); setLocal(await localStoryRepository.list()); }
      setEditing(null);
    } catch { setError("操作尚未完成，请检查网络后重试。已有作品仍可在列表中查看。"); }
    finally { setBusy(""); }
  }
  return <main className={styles.collection}>
    <header className={styles.hero}><div><p>每一本，都是你们的故事</p><h2>把想象，收藏成一本本绘本。</h2><span>{records.length} 本专属作品 · 随时翻开，继续创造</span></div><Link href="/#story-creation">＋ 创作新绘本</Link></header>
    {session && sync.error ? <p role="alert">{sync.error}<button className={styles.retry} type="button" disabled={sync.loading} onClick={() => void sync.refresh()}>{sync.loading ? "正在读取…" : "重新加载"}</button></p> : null}
    <div className={styles.toolbar}><div className={styles.filters} aria-label="作品状态">{[["all","全部作品"],["complete","已完成"],["pending","待完成"]].map(([value,label])=><button key={value} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}</button>)}</div><input type="search" aria-label="搜索我的绘本" placeholder="搜索作品名称…" value={search} onChange={event=>setSearch(event.target.value)} /></div>
    {error ? <p role="alert">{error}</p> : null}
    {editing ? <form className={styles.edit} onSubmit={event=>{event.preventDefault();void act(editing,"rename");}}><label>绘本名称<input autoFocus maxLength={120} value={title} onChange={event=>setTitle(event.target.value)} /></label><button disabled={!!busy || !title.trim()} type="submit">保存名称</button><button disabled={!!busy} type="button" onClick={()=>setEditing(null)}>取消</button></form> : null}
    {!records.length ? (session && sync.error ? <section className={styles.empty}><span>✦</span><h3>账号书架暂时没能读取</h3><p>作品仍保存在账号里，请检查网络后重试。</p><button className={styles.retry} type="button" disabled={sync.loading} onClick={() => void sync.refresh()}>{sync.loading ? "正在读取…" : "重新加载"}</button></section> : <section className={styles.empty}><span>✦</span><h3>{loading ? "正在整理你的书架…" : "第一本绘本，从一个小小的想法开始"}</h3>{!loading ? <><p>写下今天的小事，让孩子成为故事的主角。</p><Link href="/#story-creation">开始创作 →</Link></> : null}</section>) : !visible.length ? <p className={styles.empty}>没有找到符合条件的作品，试试其他名称或状态。</p> : null}
    <section className={styles.grid} aria-label={session ? "账号绘本" : "本机绘本"}>{visible.map(story => {
      const cover = story.result.pages.find(page=>page.imageUrl && !page.imageUrl.startsWith("data:image/svg+xml"))?.imageUrl;
      return <article className={styles.book} key={story.clientStoryId}>
        <button className={styles.open} disabled={!!busy} onClick={()=>void act(story,"open")} aria-label={`阅读《${story.result.coverTitle}》`}><span className={styles.cover}>{cover ? <img src={cover} alt="" loading="lazy" /> : <span>{story.result.coverTitle}</span>}{story.status !== "complete" ? <small>待完成</small> : null}</span><h3>{story.result.coverTitle}</h3></button>
        <div className={styles.bookFooter}><button className={styles.read} disabled={!!busy} onClick={()=>void act(story,"open")}>{busy===story.clientStoryId ? "处理中…" : story.status === "complete" ? "翻开绘本" : "继续创作"}</button><details className={styles.more}><summary aria-label={`管理《${story.result.coverTitle}》`}>•••</summary><div><button disabled={!!busy} onClick={()=>{setEditing(story);setTitle(story.result.coverTitle);}}>改标题</button><button className={styles.delete} disabled={!!busy} onClick={()=>void act(story,"delete")}>删除</button></div></details></div>
      </article>;
    })}</section>
  </main>;
}
