"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Lightbulb, X } from "@phosphor-icons/react";
import { drafts, stories } from "@/lib/client-content";
import { normalizeStoryText, STORY_TEXT_MAX_LENGTH, STORY_TEXT_TITLE_MAX_LENGTH, type StoryText } from "@/lib/stories/story-text-model";
import { DEFAULT_STORYBOARD_PAGE_COUNT, isStoryboardPageCount } from "@/lib/storyboard-split";
import type { Inspiration } from "@/lib/inspirations/inspiration-model";
import { clearCreationTask, readCreationTask, saveCreationTask, takeInspiration } from "@/features/create/session";
import { Button, Field, IconButton, PageHeader, Segmented, Toast } from "@/ui";
import { queryTask, startBoard, startStory, type EditorTask } from "./generation";
import { useLeaveGuard } from "./useLeaveGuard";
import styles from "./StoryEditor.module.css";

const stages = [{ label: "写故事", value: "write" }, { label: "生成分镜", value: "board" }] as const;
const failure = (cause: unknown) => cause instanceof Error ? cause.message : "操作失败，请重试。";

export default function StoryEditor({ id, board, resume }: { id: string; board: boolean; resume: boolean }) {
  const router = useRouter();
  const [stage, setStage] = useState<"write" | "board">(board ? "board" : "write");
  const [reference, setReference] = useState<Inspiration | null>(null);
  const [saved, setSaved] = useState<StoryText | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [generated, setGenerated] = useState(false);
  const [count, setCount] = useState<number>(DEFAULT_STORYBOARD_PAGE_COUNT);
  const [instruction, setInstruction] = useState("");
  const [pages, setPages] = useState<{ text: string; description: string }[]>([]);
  const [coverDescription, setCoverDescription] = useState("");
  const [backDescription, setBackDescription] = useState("");
  const [draftId, setDraftId] = useState("");
  const [task, setTask] = useState<EditorTask | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const consumed = useRef(false);
  const mounted = useRef(false);
  const dirty = title !== (saved?.title ?? "") || text !== (saved?.text ?? "");
  const locked = busy || !!task;
  const pending = pages.length > 0 && !draftId;
  useLeaveGuard(task ? "" : pending ? "分镜尚未保存，确定放弃并离开吗？" : dirty ? "故事尚未保存，确定离开吗？" : "");

  function loadStory(story: StoryText) {
    setSaved(story);
    setTitle(story.title);
    setText(story.text);
    setReference(null);
  }

  useEffect(() => {
    mounted.current = true;
    let current = true;
    if (id === "new" && !consumed.current && !resume) {
      consumed.current = true;
      setReference(takeInspiration());
    }
    async function load() {
      const record = id === "new" ? null : await stories.get(id);
      if (!current) return;
      if (record) loadStory(record);
      const active = readCreationTask();
      if (resume && active?.storyId === id) {
        setStage(active.kind === "story" ? "write" : "board");
        setTask(active);
      }
      setBusy(false);
    }
    load().catch(cause => { if (current) setError(failure(cause)); });
    return () => { current = false; mounted.current = false; };
  }, [id, resume]);

  useEffect(() => {
    if (!task) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(active: EditorTask) {
      try {
        const result = await queryTask(active);
        if (disposed) return;
        if (!result) {
          timer = setTimeout(() => poll(active), 1000);
          return;
        }
        if (result.kind === "board") {
          setCount(result.pages.length);
          setPages(result.pages.map((text, i) => ({ text, description: result.descriptions[i] })));
          setCoverDescription(result.coverDescription);
          setBackDescription(result.backDescription);
          setDraftId("");
        } else {
          setTitle(result.title);
          setText(result.text);
          setReference(null);
          setGenerated(true);
        }
      } catch (cause) {
        if (disposed) return;
        setError(failure(cause));
      }
      clearCreationTask(active.taskId);
      setTask(null);
    }
    timer = setTimeout(() => poll(task), 450);
    return () => { disposed = true; clearTimeout(timer); };
  }, [task]);

  async function run(action: () => Promise<void>) {
    if (locked) return;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(failure(cause)); }
    finally { setBusy(false); }
  }

  async function persist() {
    if (!dirty && saved) return saved;
    const fields = { title: title.trim(), text: normalizeStoryText(text) };
    if (!fields.text) throw new Error("先写一点故事正文吧。");
    if (fields.text.length > STORY_TEXT_MAX_LENGTH) throw new Error("故事正文超出字数上限，请精简后再保存。");
    const story = saved ? await stories.update(saved.id, fields)
      : await stories.create({ ...fields, source: generated ? "generated" : "written" });
    loadStory(story);
    return story;
  }

  async function generate(kind: EditorTask["kind"]) {
    if (readCreationTask()) throw new Error("还有生成任务，请先回到创作页继续该任务。");
    let next: EditorTask;
    if (kind === "story" && reference) {
      if (dirty && !confirm("生成后会替换当前的标题和正文，继续吗？")) return;
      const { taskId } = await startStory(reference);
      next = { taskId, kind, storyId: id };
    } else {
      if (pending && !confirm("重新生成将替换未保存的分镜，继续吗？")) return;
      if (!isStoryboardPageCount(count)) throw new Error("内页数必须是 4 的倍数，且不少于 4 页。");
      const story = await persist();
      setStage("board");
      const { taskId } = await startBoard(story.id, count, instruction);
      next = { taskId, kind: "board", storyId: story.id };
    }
    saveCreationTask(next);
    if (!mounted.current) return;
    if (next.storyId !== id) router.replace(`/create/story/${next.storyId}?resume=1`);
    else setTask(next);
  }

  function move(index: number, delta: number) {
    const next = [...pages];
    const other = index + delta;
    [next[index], next[other]] = [next[other], next[index]];
    setPages(next);
  }

  return <main className={styles.editor}>
    <PageHeader title={stage === "write" ? saved ? "编辑故事" : "新故事" : title || "故事分镜"}
      actions={<Segmented label="故事创作阶段" options={stages} value={stage} onChange={next => {
        if (locked || next === stage) return;
        if (pending && !confirm("分镜尚未保存，返回正文将放弃本次分镜，继续吗？")) return;
        setStage(next); setPages([]); setDraftId(""); setError("");
      }} />} />
    {error && <Toast tone="error" onClose={() => setError("")}>{error}</Toast>}
    {reference && <aside className={styles.reference}>
      <Lightbulb size={24} /><div><small>正在参考 · {reference.occurredOn}</small><p>{reference.statement}</p></div>
      <IconButton label="移除参考灵感" disabled={locked} onClick={() => setReference(null)}><X size={18} /></IconButton>
    </aside>}
    {task && <Toast>正在生成{task.kind === "board" ? "分镜" : "故事"}，可离开后从「创作」继续。</Toast>}
    {stage === "write" ? <>
      <section className={styles.paper}>
        <Field label="故事标题"><input value={title} disabled={locked} maxLength={STORY_TEXT_TITLE_MAX_LENGTH}
          placeholder="给故事起个名字" onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="故事正文" hint={`${text.length} / ${STORY_TEXT_MAX_LENGTH} 字`}>
          <textarea disabled={locked} value={text} rows={11} maxLength={STORY_TEXT_MAX_LENGTH} placeholder="从第一句话开始，或粘贴已经写好的故事……" onChange={e => setText(e.target.value)} />
        </Field>
        {reference && <Button disabled={locked} onClick={() => run(() => generate("story"))}>根据灵感生成故事</Button>}
      </section>
      <footer className={styles.actions}>
        {saved && !dirty && <small role="status">已保存</small>}
        <Button disabled={locked} variant="secondary" onClick={() => run(async () => {
          const story = await persist();
          if (mounted.current && id !== story.id) router.replace(`/create/story/${story.id}`);
        })}>保存故事</Button>
        <Button disabled={locked || !text.trim()} onClick={() => run(() => generate("board"))}>生成分镜</Button>
      </footer>
    </> : draftId ? <section className={styles.success}>
      <h2 role="status">已创建草稿</h2><Link href={`/drafts/${draftId}`}>打开草稿 →</Link>
    </section> : <>
      <Field label="分镜要求（选填）"><textarea rows={2} maxLength={1000} disabled={locked} value={instruction}
        placeholder="例如：用特写表现主角的表情，结尾留一个安静的远景。" onChange={e => setInstruction(e.target.value)} /></Field>
      <div className={styles.toolbar}>
        <label>内页数 <input type="number" inputMode="numeric" min={4} step={4} disabled={locked}
          value={count} onChange={e => setCount(Number(e.target.value))} /></label>
        <Button disabled={locked || !text.trim() || !isStoryboardPageCount(count)} onClick={() => run(() => generate("board"))}>{pending ? "重新生成分镜" : "开始生成分镜"}</Button>
      </div>
      {!isStoryboardPageCount(count) && <small role="alert">内页数必须是 4 的倍数，且不少于 4 页。</small>}
      {!pending && !task && <p>{text.trim() ? "AI 将编排每页文字和画面。确认后会自动创建草稿。" : "请先在「写故事」里输入正文。"}</p>}
      {pending && <Field label="封面画面描述"><textarea rows={2} value={coverDescription} maxLength={4000} disabled={locked} onChange={e => setCoverDescription(e.target.value)} /></Field>}
      {pages.map((page, index) => <section className={styles.scene} key={index}>
        <strong>{String(index + 1).padStart(2, "0")}</strong>
        <div className={styles.sceneFields}>
          <Field label={`第 ${index + 1} 页文字`}><textarea rows={2} value={page.text} maxLength={4000} disabled={locked}
            onChange={e => setPages(pages.map((item, i) => i === index ? { ...item, text: e.target.value } : item))} /></Field>
          <Field label={`第 ${index + 1} 页画面描述`}><textarea rows={3} value={page.description} maxLength={4000} disabled={locked}
            onChange={e => setPages(pages.map((item, i) => i === index ? { ...item, description: e.target.value } : item))} /></Field>
        </div>
        <div>
          <IconButton label={`上移第 ${index + 1} 页`} disabled={locked || !index} onClick={() => move(index, -1)}><ArrowUp /></IconButton>
          <IconButton label={`下移第 ${index + 1} 页`} disabled={locked || index === pages.length - 1} onClick={() => move(index, 1)}><ArrowDown /></IconButton>
        </div>
      </section>)}
      {pending && <Field label="封底画面描述"><textarea rows={2} value={backDescription} maxLength={4000} disabled={locked} onChange={e => setBackDescription(e.target.value)} /></Field>}
      {pending && <footer className={styles.actions}>
        <small>确认后保存为草稿</small>
        <Button disabled={locked || !saved || pages.every(page => !page.text.trim())} onClick={() => run(async () => {
          if (!saved) return;
          const draft = await drafts.create({ storyId: saved.id, title: saved.title, coverText: saved.title,
            innerTexts: pages.map(p => p.text), descriptions: pages.map(p => p.description), coverDescription, backDescription });
          setDraftId(draft.id);
        })}>确认分镜</Button>
      </footer>}
    </>}
  </main>;
}
