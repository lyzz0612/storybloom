"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { X } from "@phosphor-icons/react";
import { inspirations } from "@/lib/client-content";
import { inspirationSchema, type Inspiration, type InspirationPhoto } from "@/lib/inspirations/inspiration-model";
import { Button, Field, IconButton, Toast } from "@/ui";
import styles from "./Inspiration.module.css";

function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function readPhoto(file: File) {
  return new Promise<{ name: string; dataUrl: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, dataUrl: String(reader.result) });
    reader.onerror = () => reject(new Error("照片读取失败，请重新选择。"));
    reader.readAsDataURL(file);
  });
}

export default function InspirationForm({ item, onDone, onCancel }: {
  item: Inspiration | null; onDone: () => void; onCancel?: () => void;
}) {
  const [photos, setPhotos] = useState<(InspirationPhoto | { name: string; dataUrl: string })[]>(item?.photos || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function addPhotos(files: File[]) {
    setError("");
    if (files.length + photos.length > 6) return setError("每条灵感最多保存 6 张照片。");
    if (files.some(file => file.size > 8 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type))) {
      return setError("请选择不超过 8 MB 的 PNG、JPEG 或 WebP 照片。");
    }
    setBusy(true);
    try { setPhotos([...photos, ...await Promise.all(files.map(readPhoto))]); }
    catch { setError("照片读取失败，请重新选择。"); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const parsed = inspirationSchema.safeParse({ ...Object.fromEntries(fields), readingStage: fields.get("readingStage") || null,
      photos: photos.map(photo => "id" in photo ? { id: photo.id } : photo) });
    if (!parsed.success) return setError("请填写发生日期、孩子和一句话记录，不能只填空格。");
    setError("");
    setBusy(true);
    try {
      if (item) await inspirations.update(item.id, parsed.data);
      else await inspirations.create(parsed.data);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "灵感未能保存，请稍后重试。");
      setBusy(false);
    }
  }

  return <form onSubmit={submit} className={styles.entry}>
    <Field label="发生日期"><input name="occurredOn" required type="date" defaultValue={item?.occurredOn ?? today()} /></Field>
    <Field label="孩子"><input name="childName" required maxLength={40} defaultValue={item?.childName} placeholder="孩子的名字或昵称" /></Field>
    <Field label="一句话记录"><textarea name="statement" required maxLength={300} rows={3} defaultValue={item?.statement} placeholder="今天发生了什么？" /></Field>
    <Field label="现场照片" hint="选填，最多 6 张，每张不超过 8 MB。">
      <input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy || photos.length >= 6}
        onChange={e => { void addPhotos(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    </Field>
    {photos.length > 0 && <div className={styles.photos}>{photos.map((photo, index) => <div key={index}>
      <Image width={96} height={96} src={"url" in photo ? photo.url : photo.dataUrl} alt={photo.name} />
      <IconButton label={`移除第 ${index + 1} 张照片`} variant="secondary" disabled={busy}
        onClick={() => setPhotos(photos.filter((_, i) => i !== index))}><X /></IconButton>
    </div>)}</div>}
    <Field label="家长补充"><textarea name="note" maxLength={2000} rows={3} defaultValue={item?.note} placeholder="选填，记下当时的细节" /></Field>
    <Field label="确认的事实"><textarea name="facts" maxLength={1000} rows={2} defaultValue={item?.facts} placeholder="选填，希望故事中保留的事实" /></Field>
    <Field label="允许的想象"><textarea name="allowedImaginations" maxLength={1000} rows={2} defaultValue={item?.allowedImaginations} placeholder="选填，可以加入哪些想象？" /></Field>
    <Field label="阅读阶段"><select name="readingStage" defaultValue={item?.readingStage ?? ""}>
      <option value="">暂不指定</option>{["2-3", "4-5", "6-8"].map(stage => <option key={stage} value={stage}>{stage} 岁</option>)}
    </select></Field>
    <footer className={styles.bottom}>
      {error && <Toast tone="error">{error}</Toast>}
      <div className={styles.tools}>
        {onCancel && <Button variant="secondary" disabled={busy} onClick={onCancel}>取消</Button>}
        <Button type="submit" busy={busy}>保存灵感</Button>
      </div>
    </footer>
  </form>;
}
