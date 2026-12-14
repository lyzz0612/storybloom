"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Plus, X } from "@phosphor-icons/react";
import { contentRequest } from "@/lib/client-content";
import { createWorkspaceId } from "@/lib/content-id";
import {
  createLibraryDraftCharacter, DRAFT_CHARACTER_LIMIT, DRAFT_CHARACTER_ROLE_LABELS,
  mergeDraftCharacters, type DraftCharacter, type DraftCharacterRole,
} from "@/lib/draft-characters";
import { ILLUSTRATION_STYLES } from "@/lib/drafts/draft-model";
import type { IllustrationStyle } from "@/types";
import { Button, Field, IconButton, Segmented, Toast } from "@/ui";
import styles from "./Panels.module.css";

type Props = {
  characters: DraftCharacter[]; style: IllustrationStyle;
  onCharacters: (value: DraftCharacter[]) => void; onStyle: (value: IllustrationStyle) => void;
  onRecognize: () => void; recognizing: boolean; canRecognize: boolean;
};
type Member = Parameters<typeof createLibraryDraftCharacter>[0];

export default function Cast({ characters, style, onCharacters, onStyle, onRecognize, recognizing, canRecognize }: Props) {
  const [members, setMembers] = useState<Member[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const full = characters.length >= DRAFT_CHARACTER_LIMIT;
  useEffect(() => {
    let active = true;
    setFailed(false);
    contentRequest<{ characters: Member[] }>("family/characters").then(
      result => { if (active) setMembers(result.characters); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [attempt]);

  function add(character: DraftCharacter) {
    const next = mergeDraftCharacters(characters, [character]);
    if (next.length === characters.length) {
      setError(full ? "角色已满，请先移除一位。" : "这位角色或同名角色已在草稿中。");
      return false;
    }
    setError("");
    onCharacters(next);
    return true;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") || "").trim();
    if (!name) return setError("请填写角色名称。");
    if (add({ id: createWorkspaceId("char"), name, source: "manual", role: data.get("role") as DraftCharacterRole,
      appearance: String(data.get("appearance") || "").trim() || undefined })) event.currentTarget.reset();
  }

  return <div className={styles.stack}>
    <section className={styles.card}>
      <div className={styles.bar}><h2>插画风格</h2>
        <Segmented label="画风" options={ILLUSTRATION_STYLES} value={style} onChange={onStyle} />
      </div>
      <small className={styles.note}>画风和角色用于后续插画生成。已有插画和家庭角色库不会改变。</small>
    </section>
    <section className={styles.card}>
      <div className={styles.bar}>
        <h2>出场角色 · {characters.length} / {DRAFT_CHARACTER_LIMIT}</h2>
        <Button variant="secondary" disabled={full || !canRecognize} busy={recognizing} onClick={onRecognize}>
          {recognizing ? "正在识别角色…" : "AI 识别角色"}
        </Button>
      </div>
      {!characters.length && <p className={styles.note}>从家庭角色中选择，或为这本书添加一位临时角色。</p>}
      {characters.map(c => <div key={c.id} className={styles.person}>
        <strong>{c.name}</strong><small>{DRAFT_CHARACTER_ROLE_LABELS[c.role]} · {c.source === "library" ? "家庭角色" : "本书角色"}</small>
        <IconButton label={`移除${c.name}`} onClick={() => { setError(""); onCharacters(characters.filter(item => item.id !== c.id)); }}><X /></IconButton>
        {c.appearance && <p>{c.appearance}</p>}
      </div>)}
    </section>
    {error && <Toast tone="error" onClose={() => setError("")}>{error}</Toast>}
    <div className={styles.columns}>
      <section className={styles.card}>
        <h2>家庭角色</h2>
        {failed ? <Button variant="secondary" onClick={() => retry(n => n + 1)}>重新加载家庭角色</Button>
          : !members ? <p role="status">正在读取角色…</p>
          : !members.length ? <p className={styles.note}>可以先去「我的角色」添加家人。</p>
          : <div className={styles.bar}>{members.map(m => {
            const selected = characters.some(c => c.familyCharacterId === m.id);
            return <Button key={m.id} disabled={full || selected} variant="secondary" onClick={() => {
              const copy = createLibraryDraftCharacter(m);
              add({ ...copy, appearance: copy.appearance?.slice(0, 300) });
            }}>{!selected && <Plus aria-hidden />}{m.display_name}{selected && " · 已选"}</Button>;
          })}</div>}
      </section>
      <form className={styles.card} onSubmit={submit}>
        <h2>临时角色</h2>
        <Field label="角色名称"><input name="name" required maxLength={40} placeholder="例如：小松鼠" /></Field>
        <Field label="角色身份"><select name="role" defaultValue="other">
          {Object.entries(DRAFT_CHARACTER_ROLE_LABELS).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
        </select></Field>
        <Field label="外貌特点（选填）"><textarea name="appearance" maxLength={300} rows={2} /></Field>
        <Button type="submit" disabled={full}>添加临时角色</Button>
      </form>
    </div>
  </div>;
}
