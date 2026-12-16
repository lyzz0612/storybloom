"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { contentRequest } from "@/lib/client-content";
import { isSupportedPrivateImage, preparePrivateImage } from "@/lib/client-images";
import {
  DRAFT_CHARACTER_LIMIT,
  DRAFT_CHARACTER_ROLE_LABELS,
  type DraftCharacter,
  type DraftCharacterReference,
} from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";
import type { BookStyleTokens, BookThemeId } from "@/lib/book-layout";
import { Button, Field, IconButton, Segmented, Toast } from "@/ui";
import styles from "./Panels.module.css";

type Props = {
  draftId: string;
  characters: DraftCharacter[];
  style: IllustrationStyle;
  theme: BookThemeId;
  styleOptions?: Array<{ id: string; name: string }>;
  layoutOptions?: Array<{ id: string; name: string; tokens: BookStyleTokens }>;
  onCharacters: (value: DraftCharacter[]) => void;
  onStyle: (value: IllustrationStyle) => void;
  onTheme: (value: BookThemeId) => void;
  onRecognize: () => void;
  recognizing: boolean;
  canRecognize: boolean;
  /** Flushes the draft autosave so the server sees the latest cast before a write. */
  flushSave?: () => Promise<void>;
};

type Member = {
  id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description?: string | null;
  source_photo_path?: string | null;
  canonical_photo_path?: string | null;
};

const FAMILY_BUCKET = "family-photos";

function mediaUrl(bucket: string, path: string) {
  return `/api/media/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function referenceImageRequest(
  draftId: string,
  characterId: string,
  method: "POST" | "DELETE",
  image?: Blob,
) {
  const query = `draftId=${encodeURIComponent(draftId)}&characterId=${encodeURIComponent(characterId)}`;
  const response = await fetch(`/api/draft-characters/reference-image?${query}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    ...(image
      ? { headers: { "Content-Type": image.type || "image/webp" }, body: image }
      : {}),
  });
  const body = (await response.json().catch(() => null)) as
    | { error?: string; characters?: DraftCharacter[] }
    | null;
  if (!response.ok || !body?.characters) {
    throw new Error(body?.error || "形象图片操作失败，请稍后重试。");
  }
  return body.characters;
}

function referenceSourceLabel(character: DraftCharacter) {
  if (character.familyCharacterId) return "我的角色";
  if (character.referenceImage?.source === "uploaded") return "上传形象";
  return character.referenceImage ? "本书形象" : "未定形象";
}

export default function Cast({
  draftId,
  characters,
  style,
  theme,
  styleOptions,
  layoutOptions,
  onCharacters,
  onStyle,
  onTheme,
  onRecognize,
  recognizing,
  canRecognize,
  flushSave,
}: Props) {
  const [members, setMembers] = useState<Member[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [referenceBusy, setReferenceBusy] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const styleChoices = (styleOptions?.length ? styleOptions : [{ id: style, name: style }])
    .map(item => ({ value: item.id, label: item.name }));
  const layoutChoices = (layoutOptions?.length ? layoutOptions : [{ id: theme, name: theme }])
    .map(item => ({ value: item.id, label: item.name }));

  useEffect(() => {
    let active = true;
    setFailed(false);
    contentRequest<{ characters: Member[] }>("family/characters").then(
      result => { if (active) setMembers(result.characters); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [attempt]);

  function update(id: string, patch: Partial<DraftCharacter>) {
    // Image writes are authoritative on the server; editing mid-upload would
    // autosave a cast that still lacks the new reference.
    if (imageBusy) return;
    onCharacters(characters.map(character => character.id === id ? { ...character, ...patch } : character));
  }

  function bindFamily(character: DraftCharacter, memberId: string) {
    const member = members?.find(item => item.id === memberId);
    if (!member) return;
    const path = member.canonical_photo_path || member.source_photo_path;
    if (!path) {
      setError(`「${member.display_name}」还没有形象图片，请先到「我的角色」上传。`);
      return;
    }
    setError("");
    update(character.id, {
      familyCharacterId: member.id,
      referenceImage: { bucket: FAMILY_BUCKET, path, source: "library" },
    });
  }

  async function generateReference(character: DraftCharacter) {
    if (referenceBusy) return;
    setReferenceBusy(character.id);
    setError("");
    try {
      const result = await contentRequest<{ referenceImage: DraftCharacterReference }>("draft-characters/reference", "POST", {
        draftId,
        characterId: character.id,
        name: character.name,
        role: character.role,
        appearance: character.appearance ?? "",
        style,
      });
      update(character.id, { referenceImage: result.referenceImage, familyCharacterId: undefined });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "参考形象生成失败，请重试。");
    } finally {
      setReferenceBusy(null);
    }
  }

  async function uploadReference(character: DraftCharacter, file: File) {
    if (imageBusy) return;
    if (!isSupportedPrivateImage(file)) {
      setError("请选择 8MB 内的 JPG、PNG 或 WebP 图片。");
      return;
    }
    setImageBusy(character.id);
    setError("");
    try {
      await flushSave?.();
      const image = await preparePrivateImage(file, { maxDimension: 1600, quality: 0.9 });
      onCharacters(await referenceImageRequest(draftId, character.id, "POST", image));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "形象图片上传失败，请重试。");
    } finally {
      setImageBusy(null);
    }
  }

  async function removeReference(character: DraftCharacter) {
    if (imageBusy || !character.referenceImage) return;
    setImageBusy(character.id);
    setError("");
    try {
      await flushSave?.();
      onCharacters(await referenceImageRequest(draftId, character.id, "DELETE"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "形象图片移除失败，请重试。");
    } finally {
      setImageBusy(null);
    }
  }

  async function saveAsFamily(character: DraftCharacter) {
    if (!character.referenceImage || savingId) return;
    setSavingId(character.id);
    setError("");
    try {
      const result = await contentRequest<{ familyCharacterId: string; referenceImage: DraftCharacterReference }>("draft-characters/save-family", "POST", {
        draftId,
        characterId: character.id,
        name: character.name,
        role: character.role,
        appearance: character.appearance ?? "",
        referenceImage: character.referenceImage,
      });
      update(character.id, { familyCharacterId: result.familyCharacterId, referenceImage: result.referenceImage });
      retry(n => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败，请重试。");
    } finally {
      setSavingId(null);
    }
  }

  return <div className={styles.stack}>
    <section className={styles.card}>
      <div className={styles.bar}><h2>插画风格</h2>
        <Segmented label="画风" options={styleChoices} value={style} onChange={onStyle} />
      </div>
      <div className={styles.bar}><h2>版式主题</h2>
        <Segmented label="版式主题" options={layoutChoices} value={theme} onChange={onTheme} />
      </div>
      <small className={styles.note}>画风与版式主题作用于后续页面；已有插画和已发布绘本不受影响。</small>
    </section>
    <section className={styles.card}>
      <div className={styles.bar}>
        <h2>出场角色 · {characters.length} / {DRAFT_CHARACTER_LIMIT}</h2>
        <Button variant="secondary" disabled={!canRecognize || imageBusy !== null} busy={recognizing} onClick={onRecognize}>
          {recognizing ? "正在识别角色…" : characters.length ? "重新识别角色" : "AI 识别角色"}
        </Button>
      </div>
      {!characters.length && <p className={styles.note}>角色由 AI 从故事正文自动识别，不能手动添加。</p>}
      {characters.map(character => {
        const url = character.referenceImage
          ? mediaUrl(character.referenceImage.bucket, character.referenceImage.path)
          : undefined;
        const busy = referenceBusy === character.id;
        return <div key={character.id} className={styles.person}>
          <div className={styles.personHead}>
            <strong>{character.name}</strong>
            <small>{DRAFT_CHARACTER_ROLE_LABELS[character.role]} · {referenceSourceLabel(character)}</small>
            <IconButton label={`移除${character.name}`} disabled={imageBusy !== null} onClick={() => { setError(""); onCharacters(characters.filter(item => item.id !== character.id)); }}><X /></IconButton>
          </div>
          <div className={styles.personBody}>
            <div className={styles.reference}>
              {url ? <Image src={url} alt={`${character.name} 参考形象`} width={96} height={96} unoptimized /> : <span>未定形象</span>}
            </div>
            <div className={styles.personFields}>
              <Field label="形象描述">
                <textarea rows={2} maxLength={300} value={character.appearance ?? ""}
                  placeholder="例如：卷卷短发，喜欢黄色雨靴"
                  disabled={imageBusy !== null}
                  onChange={event => update(character.id, { appearance: event.target.value })} />
              </Field>
              <div className={styles.personActions}>
                <Field label="用我的角色">
                  <select value={character.familyCharacterId ?? ""} disabled={!members?.length || imageBusy !== null}
                    onChange={event => { if (event.target.value) bindFamily(character, event.target.value); }}>
                    <option value="">{failed ? "加载失败" : members ? (members.length ? "选择已有形象" : "我的角色为空") : "正在读取…"}</option>
                    {(members ?? []).map(member => <option key={member.id} value={member.id}>{member.display_name}</option>)}
                  </select>
                </Field>
                <Button variant="secondary" busy={busy} disabled={(referenceBusy !== null && !busy) || imageBusy !== null} onClick={() => void generateReference(character)}>
                  {busy ? "正在生成参考图…" : "按描述生成参考图"}
                </Button>
                <Button
                  variant="secondary"
                  busy={imageBusy === character.id}
                  disabled={imageBusy !== null && imageBusy !== character.id}
                  onClick={() => fileInputs.current[character.id]?.click()}
                >
                  {imageBusy === character.id
                    ? "正在上传…"
                    : character.referenceImage ? "替换形象图" : "上传形象图"}
                </Button>
                <input
                  ref={node => { fileInputs.current[character.id] = node; }}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void uploadReference(character, file);
                  }}
                />
                {character.referenceImage && (
                  <Button
                    variant="ghost"
                    disabled={imageBusy !== null}
                    onClick={() => void removeReference(character)}
                  >
                    移除形象图
                  </Button>
                )}
                {character.referenceImage && !character.familyCharacterId && (
                  <Button variant="secondary" busy={savingId === character.id} disabled={imageBusy !== null} onClick={() => void saveAsFamily(character)}>
                    {savingId === character.id ? "正在保存…" : "保存为我的角色"}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>;
      })}
      {failed && <Button variant="secondary" onClick={() => retry(n => n + 1)}>重新加载我的角色</Button>}
    </section>
    {error && <Toast tone="error" onClose={() => setError("")}>{error}</Toast>}
  </div>;
}
