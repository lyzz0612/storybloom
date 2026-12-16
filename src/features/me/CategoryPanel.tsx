"use client";

import { useState } from "react";
import { PencilSimple, Trash, X } from "@phosphor-icons/react";
import { bookCategories } from "@/lib/client-content";
import {
  BOOK_CATEGORY_NAME_MAX_LENGTH,
  type BookCategorySummary,
} from "@/lib/books/book-model";
import AdaptivePanel from "@/shell/AdaptivePanel";
import { Button, Field, IconButton, Toast } from "@/ui";
import styles from "./Collection.module.css";

/**
 * Creating, renaming and deleting the signed-in parent's categories. Deletion
 * only detaches books, so the confirmation states that instead of warning about
 * lost books.
 */
export default function CategoryPanel({
  categories,
  onChanged,
  onClose,
}: {
  categories: BookCategorySummary[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<BookCategorySummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string }>();

  async function run(action: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      setEditing(null);
      setConfirming(null);
      setNotice({ tone: "success", text: message });
      onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "操作失败，请稍后重试。",
      });
    } finally {
      setBusy(false);
    }
  }

  return <AdaptivePanel title="管理分类" onClose={onClose}>
    <p className={styles.hint}>分类只有你自己能看到，一本绘本同时只属于一个分类；删除分类不会删除绘本，它们会回到「未分类」。</p>
    <form className={styles.categoryForm} onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        await bookCategories.create(name);
        setName("");
      }, "已新建分类。");
    }}>
      <Field label="新建分类">
        <input value={name} maxLength={BOOK_CATEGORY_NAME_MAX_LENGTH} placeholder="例如：睡前故事"
          onChange={event => setName(event.target.value)} />
      </Field>
      <Button type="submit" busy={busy} disabled={!name.trim()}>新建</Button>
    </form>
    {notice && <Toast tone={notice.tone} onClose={() => setNotice(undefined)}>{notice.text}</Toast>}
    {categories.length ? <ul className={styles.categoryList} aria-label="我的分类">
      {categories.map(category => <li key={category.id} className={styles.categoryItem}>
        {editing?.id === category.id
          ? <form className={styles.categoryRename} onSubmit={event => {
            event.preventDefault();
            void run(() => bookCategories.rename(category.id, editing.name), "已重命名分类。");
          }}>
            <input aria-label={`重命名分类 ${category.name}`} value={editing.name}
              maxLength={BOOK_CATEGORY_NAME_MAX_LENGTH} autoFocus
              onChange={event => setEditing({ id: category.id, name: event.target.value })} />
            <Button type="submit" busy={busy} disabled={!editing.name.trim()}>保存</Button>
            <IconButton label="取消重命名" disabled={busy} onClick={() => setEditing(null)}><X /></IconButton>
          </form>
          : confirming?.id === category.id
            ? <div className={styles.categoryConfirm}>
              <p>删除「{category.name}」？{category.bookCount > 0
                ? `${category.bookCount} 本绘本会变为未分类，绘本本身不会删除。`
                : "这个分类下还没有绘本。"}</p>
              <div className={styles.rowActions}>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirming(null)}>取消</Button>
                <Button variant="danger" busy={busy}
                  onClick={() => void run(() => bookCategories.remove(category.id), "已删除分类，绘本已归为未分类。")}>确认删除</Button>
              </div>
            </div>
            : <>
              <span className={styles.categoryName}>{category.name}<small>{category.bookCount} 本绘本</small></span>
              <div className={styles.rowActions}>
                <IconButton label={`重命名分类 ${category.name}`}
                  onClick={() => setEditing({ id: category.id, name: category.name })}><PencilSimple /></IconButton>
                <IconButton label={`删除分类 ${category.name}`}
                  onClick={() => setConfirming(category)}><Trash /></IconButton>
              </div>
            </>}
      </li>)}
    </ul> : <p className={styles.hint}>还没有分类，先在上方建一个。</p>}
  </AdaptivePanel>;
}
