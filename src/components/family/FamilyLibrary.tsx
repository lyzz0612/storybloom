"use client";

import { useCallback, useEffect, useState } from "react";
import AdaptivePanel from "@/shell/AdaptivePanel";
import { Button, EmptyState, PageHeader, Toast } from "@/ui";
import styles from "./FamilyLibrary.module.css";
import {
  Camera,
  Crop,
  FolderSimple,
  ImageSquare,
  MagicWand,
  Microphone,
  PencilSimple,
  Plus,
  SpeakerSlash,
  SpinnerGap,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { preparePrivateImage } from "@/lib/client-images";
import CharacterImageCropDialog, {
  getFamilyImageCropStyle,
} from "@/components/family/CharacterImageCropDialog";
import FamilyVoiceDialog, {
  type FamilyVoiceRecording,
} from "@/components/family/FamilyVoiceDialog";
import {
  MAX_FAMILY_CHARACTER_GENERATIONS,
  getRemainingFamilyCharacterGenerations,
  normalizeFamilyCharacterGenerationCount,
} from "@/lib/family-character-generation";
import {
  DEFAULT_FAMILY_IMAGE_CROP,
  normalizeFamilyImageCrop,
  type FamilyImageCrop,
} from "@/lib/family-image-crop";
import {
  dedupeFamilyCharacters,
  findReusableFamilyCharacter,
} from "@/lib/family-character-dedupe";
import {
  createFamilyCharacterGroup,
  deleteFamilyCharacter,
  deleteFamilyCharacterGroup,
  deleteFamilyCharacters,
  loadFamilyData,
  renameFamilyCharacterGroup,
  updateFamilyCharacter,
  uploadFamilyPhoto,
  upsertFamilyCharacter,
  type FamilyCharacterGroup,
} from "@/lib/repositories/family-character-repository";
import {
  listFamilyCharacterVoices,
  removeFamilyVoiceSamples,
  uploadFamilyVoiceSample,
  type FamilyCharacterVoiceSafeRow,
} from "@/lib/repositories/family-character-voice-repository";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  FAMILY_VOICE_TARGET_MODEL,
  isFamilyVoiceCloningEnabled,
  isFamilyVoiceProcessingStale,
} from "@/lib/family-voice";
import {
  forgetPendingFamilyVoiceUpload,
  readPendingFamilyVoiceUploads,
  reconcilePendingFamilyVoiceUploads,
  rememberPendingFamilyVoiceUpload,
} from "@/lib/family-voice-pending-upload";

type Character = {
  id: string;
  display_name: string;
  relationship: string;
  group_id: string | null;
  kind: "person" | "pet";
  description: string | null;
  source_photo_path: string | null;
  canonical_photo_path: string | null;
  source_crop: FamilyImageCrop | null;
  canonical_crop: FamilyImageCrop | null;
  cartoonize: boolean;
  canonical_generation_count: number;
  status: string;
  error_message: string | null;
  sort_order: number;
};

type CharacterForm = {
  name: string;
  groupId: string;
  kind: "person" | "pet";
  description: string;
  file?: File;
  cartoonize: boolean;
  guardianConsentConfirmed: boolean;
};

const UNGROUPED = "__ungrouped__";
const ALL_GROUPS = "__all__";
const KIND_LABELS: Record<Character["kind"], string> = {
  person: "人物",
  pet: "动物或其他",
};
const STATUS_LABELS: Record<string, string> = {
  draft: "仅文字描述",
  source_uploaded: "参考图已保存",
  processing: "正在生成卡通形象",
  ready: "卡通形象已就绪",
  failed: "生成失败",
};

type CharacterImageSelection = {
  path: string;
  crop: unknown;
  field: "source_crop" | "canonical_crop";
  label: "真实参考图" | "卡通形象";
};

function getCharacterImageSelection(character: Character): CharacterImageSelection | null {
  if (character.cartoonize !== false && character.canonical_photo_path) {
    return {
      path: character.canonical_photo_path,
      crop: character.canonical_crop,
      field: "canonical_crop",
      label: "卡通形象",
    };
  }
  if (character.source_photo_path) {
    return {
      path: character.source_photo_path,
      crop: character.source_crop,
      field: "source_crop",
      label: "真实参考图",
    };
  }
  if (character.canonical_photo_path) {
    return {
      path: character.canonical_photo_path,
      crop: character.canonical_crop,
      field: "canonical_crop",
      label: "卡通形象",
    };
  }
  return null;
}

function getCharacterStatusLabel(character: Character) {
  if (character.source_photo_path && character.cartoonize === false) {
    return "参考图已保存";
  }
  return STATUS_LABELS[character.status] || character.status;
}

function getFamilyVoiceReconciliationStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function cleanPhoto(file: File): Promise<Blob> {
  try {
    return await preparePrivateImage(file, { maxDimension: 1600, quality: 0.88 });
  } catch (error) {
    if (error instanceof Error && error.message === "invalid-private-image") {
      throw new Error("请选择 8MB 内的 JPG、PNG 或 WebP 图片");
    }
    throw new Error("照片处理失败");
  }
}

function canAuthorizeSavedRecording(voice: FamilyCharacterVoiceSafeRow) {
  return voice.status === "ready" &&
    voice.target_model !== FAMILY_VOICE_TARGET_MODEL &&
    /\.(wav|mp3)$/i.test(voice.sample_audio_path);
}

export default function FamilyLibrary() {
  const { session, loading: loadingSession } = useAuth();
  const voiceCloningEnabled = isFamilyVoiceCloningEnabled();
  const [loading, setLoading] = useState(true);
  const [profileId, setProfileId] = useState<string>();
  const [items, setItems] = useState<Character[]>([]);
  const [groups, setGroups] = useState<FamilyCharacterGroup[]>([]);
  const [activeGroup, setActiveGroup] = useState<string>(ALL_GROUPS);
  const [managingGroups, setManagingGroups] = useState(false);
  const [batchTarget, setBatchTarget] = useState<{
    label: string;
    groupId: string | null;
    count: number;
  } | null>(null);
  const [voicesByCharacterId, setVoicesByCharacterId] = useState<
    Record<string, FamilyCharacterVoiceSafeRow>
  >({});
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Character | "new" | null>(null);
  const [cropping, setCropping] = useState<{
    character: Character;
    image: CharacterImageSelection;
  } | null>(null);
  const [voiceCharacter, setVoiceCharacter] = useState<Character | null>(null);
  const [busy, setBusy] = useState<string>();
  const [voiceBusy, setVoiceBusy] = useState<string>();
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (userId: string) => {
    const data = await loadFamilyData(true);
    if (data.profileId !== userId) throw new Error("登录账号已变更，请刷新页面。");
    const voiceRows = data.voices as FamilyCharacterVoiceSafeRow[];
    setProfileId(data.profileId);
    setGroups(data.groups);
    setItems(dedupeFamilyCharacters(data.characters as Character[]));
    setUrls(data.urls);
    setVoicesByCharacterId(
      Object.fromEntries(
        voiceRows.map((voice) => [voice.family_character_id, voice]),
      ),
    );
    const reconciliationStorage = getFamilyVoiceReconciliationStorage();
    if (reconciliationStorage) {
      void reconcilePendingFamilyVoiceUploads(
        null,
        reconciliationStorage,
        userId,
        voiceRows,
      );
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    let active = true;
    setLoading(true);
    setNotice("");
    void refresh(session.user.id)
      .catch((error) => {
        if (active) setNotice(error.message || "预设形象加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session, refresh]);

  useEffect(() => {
    if (activeGroup === ALL_GROUPS || activeGroup === UNGROUPED) return;
    if (!groups.some(group => group.id === activeGroup)) setActiveGroup(ALL_GROUPS);
  }, [activeGroup, groups]);

  const hasProcessingVoices = Object.values(voicesByCharacterId).some(
    (voice) => voice.status === "processing",
  );
  const voiceMaintenanceCharacterIds = voiceCloningEnabled
    ? Object.values(voicesByCharacterId)
        .filter((voice) => voice.status !== "deleting")
        .map((voice) => voice.family_character_id)
        .sort()
        .join(",")
    : "";

  useEffect(() => {
    if (!session || !profileId || !voiceMaintenanceCharacterIds) {
      return;
    }
    let active = true;
    let polling = false;
    const controller = new AbortController();
    const pollVoices = async () => {
      if (polling) return;
      polling = true;
      try {
        const characterIds = voiceMaintenanceCharacterIds
          ? voiceMaintenanceCharacterIds.split(",")
          : [];
        await Promise.allSettled(
          characterIds.map(async (characterId) => {
            const response = await fetch(
              `/api/family/characters/${characterId}/voice`,
              {
                signal: controller.signal,
              },
            );
            if (!response.ok) {
              throw new Error("family-voice-status-refresh-failed");
            }
          }),
        );
        if (!active) return;

        const voiceRows = await listFamilyCharacterVoices(null, {
          userId: session.user.id,
          profileId,
        });
        if (!active) return;
        setVoicesByCharacterId(
          Object.fromEntries(
            voiceRows.map((voice) => [voice.family_character_id, voice]),
          ),
        );
      } finally {
        polling = false;
      }
    };
    const runPoll = () => {
      void pollVoices().catch(() => {
        // Polling is best effort; the main page notice remains reserved for user actions.
      });
    };
    runPoll();
    const timer = window.setInterval(
      runPoll,
      hasProcessingVoices ? 10_000 : 60_000,
    );
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [
    hasProcessingVoices,
    voiceMaintenanceCharacterIds,
    profileId,
    session,
  ]);

  useEffect(() => {
    if (!session || !profileId) return;
    const timer = window.setInterval(() => {
      const storage = getFamilyVoiceReconciliationStorage();
      if (!storage || !readPendingFamilyVoiceUploads(storage, session.user.id).length) return;
      void listFamilyCharacterVoices(null, { profileId })
        .then(voices => reconcilePendingFamilyVoiceUploads(null, storage, session.user.id, voices))
        .catch(() => { /* Retry pending uploads on the next tick. */ });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [profileId, session]);

  async function save(form: CharacterForm) {
    if (!session || !profileId) throw new Error("登录状态已失效，请刷新页面后重新登录");
    setBusy("save");
    setNotice("");
    let autoGenerateId: string | undefined;
    try {
      const current =
        editing === "new"
          ? findReusableFamilyCharacter(items, form.name, {
              group_id: form.groupId || null,
            }) || null
          : editing;
      const id = current?.id || crypto.randomUUID();
      const kind = form.kind;
      if (
        current?.kind === "person" &&
        kind === "pet" &&
        voicesByCharacterId[current.id]
      ) {
        throw new Error(
          "这个形象已绑定真人声音，不能直接改为动物或其他类型。请先删除真人声音后再保存。",
        );
      }
      const currentGenerationCount = normalizeFamilyCharacterGenerationCount(
        current?.canonical_generation_count,
      );
      const needsNewCanonical = Boolean(
        form.cartoonize &&
        (form.file || current?.source_photo_path) &&
        (form.file || !current?.canonical_photo_path),
      );
      if (
        needsNewCanonical &&
        currentGenerationCount >= MAX_FAMILY_CHARACTER_GENERATIONS
      ) {
        throw new Error("这个形象已经用完 5 次卡通形象生成机会，请关闭卡通化后保存真实参考图。");
      }
      const uploadsPersonPhoto = Boolean(form.file) && kind === "person";
      if (uploadsPersonPhoto && !form.guardianConsentConfirmed) {
        throw new Error("上传人物照片前，请先确认你已获得本人或监护人的明确授权。");
      }

      let source = current?.source_photo_path || null;
      if (form.file) {
        const blob = await cleanPhoto(form.file);
        source = await uploadFamilyPhoto(null, `${session.user.id}/${id}/source.webp`, blob);
      }

      const canonical = form.file ? null : current?.canonical_photo_path || null;
      const status = source
        ? form.cartoonize
          ? canonical
            ? "ready"
            : "source_uploaded"
          : "ready"
        : "draft";

      const payload = {
        id,
        profile_id: profileId,
        user_id: session.user.id,
        display_name: form.name.trim(),
        relationship: current?.relationship ?? "",
        group_id: form.groupId || null,
        kind,
        description: form.description.trim(),
        source_photo_path: source,
        canonical_photo_path: canonical,
        source_crop: form.file
          ? DEFAULT_FAMILY_IMAGE_CROP
          : normalizeFamilyImageCrop(current?.source_crop),
        canonical_crop: form.file
          ? DEFAULT_FAMILY_IMAGE_CROP
          : normalizeFamilyImageCrop(current?.canonical_crop),
        cartoonize: form.cartoonize,
        status,
        sort_order: current?.sort_order ?? items.length,
      };
      await upsertFamilyCharacter(null, payload);
      setEditing(null);
      await refresh(session.user.id);
      const newlyEnabledCartoonization =
        current?.cartoonize === false && form.cartoonize;
      if (
        form.cartoonize &&
        source &&
        !canonical &&
        currentGenerationCount < MAX_FAMILY_CHARACTER_GENERATIONS &&
        (Boolean(form.file) || newlyEnabledCartoonization)
      ) {
        autoGenerateId = id;
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "保存失败";
      setNotice(message);
      throw cause instanceof Error ? cause : new Error(message);
    } finally {
      setBusy(undefined);
    }
    if (autoGenerateId) {
      void generate(autoGenerateId);
    }
  }

  async function generate(id: string) {
    setBusy(id);
    setNotice("");
    try {
      const response = await fetch(`/api/family/characters/${id}/generate`, {
        method: "POST",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "生成失败");
      if (session) await refresh(session.user.id);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "生成失败");
      if (session) await refresh(session.user.id);
    } finally {
      setBusy(undefined);
    }
  }

  async function remove(item: Character) {
    if (!session || !confirm(`删除「${item.display_name}」及其照片和录音？此操作不可恢复。`)) return;
    setBusy(item.id);
    setNotice("");
    try {
      const voiceSamplePath = voicesByCharacterId[item.id]?.sample_audio_path;
      if (voicesByCharacterId[item.id]) {
        await requestVoiceDeletion(item.id);
        if (voiceSamplePath) {
          const reconciliationStorage = getFamilyVoiceReconciliationStorage();
          if (reconciliationStorage) {
            forgetPendingFamilyVoiceUpload(
              reconciliationStorage,
              session.user.id,
              voiceSamplePath,
            );
          }
        }
      }
      await deleteFamilyCharacter(null, session.user.id, item.id);
      await refresh(session.user.id);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "删除失败");
    } finally {
      setBusy(undefined);
    }
  }

  async function removeGroupCharacters(target: { groupId: string | null; count: number }) {
    if (!session) throw new Error("登录状态已失效，请刷新页面后重新登录");
    setBusy("batch-delete");
    setNotice("");
    try {
      const deleted = await deleteFamilyCharacters(null, { groupId: target.groupId });
      setBatchTarget(null);
      await refresh(session.user.id);
      setNotice(`已删除 ${deleted || target.count} 个预设形象。`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "批量删除失败");
      throw cause;
    } finally {
      setBusy(undefined);
    }
  }

  async function requestVoiceDeletion(characterId: string) {
    if (!session) throw new Error("登录状态已失效，请刷新页面后重新登录");
    const response = await fetch(`/api/family/characters/${characterId}/voice`, {
      method: "DELETE",
    });
    const body = (await response.json().catch(() => null)) as
      | { error?: string; message?: string; pending?: boolean }
      | null;
    if (!response.ok) {
      throw new Error(body?.error || "真人声音删除失败，请稍后重试。");
    }
    if (response.status === 202 || body?.pending) {
      throw new Error(
        body?.message || "正在确认云端音色状态，请稍后继续删除。",
      );
    }
  }

  async function removeVoice(item: Character) {
    if (
      !session ||
      !confirm(
        `删除「${item.display_name}」的真人声音？这会撤回旁白授权并删除私有录音。已创建的旧百炼音色也会一并撤销。`,
      )
    ) {
      return;
    }
    const voice = voicesByCharacterId[item.id];
    setVoiceBusy(item.id);
    setNotice("");
    try {
      await requestVoiceDeletion(item.id);
      if (voice?.sample_audio_path) {
        const reconciliationStorage = getFamilyVoiceReconciliationStorage();
        if (reconciliationStorage) {
          forgetPendingFamilyVoiceUpload(
            reconciliationStorage,
            session.user.id,
            voice.sample_audio_path,
          );
        }
      }
      await refresh(session.user.id);
      setNotice(`「${item.display_name}」的真人声音已删除。`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "真人声音删除失败");
      try {
        await refresh(session.user.id);
      } catch {
        // Preserve the deletion error as the actionable notice.
      }
    } finally {
      setVoiceBusy(undefined);
    }
  }

  const selectedVoice = voiceCharacter ? voicesByCharacterId[voiceCharacter.id] : undefined;
  const canReuseSample = !!selectedVoice && canAuthorizeSavedRecording(selectedVoice);

  async function createVoice(recording: FamilyVoiceRecording | null) {
    if (!voiceCloningEnabled) {
      throw new Error("真人声音功能暂未开放。");
    }
    if (!session || !voiceCharacter) {
      throw new Error("登录状态已失效，请刷新页面后重新登录");
    }
    const character = voiceCharacter;
    const sampleAudioPath = recording
      ? `${session.user.id}/${character.id}/${crypto.randomUUID()}.wav`
      : canReuseSample ? selectedVoice.sample_audio_path : null;
    if (!sampleAudioPath) throw new Error("请先录制一段声音。");

    setVoiceBusy(character.id);
    setNotice("");
    try {
      const reconciliationStorage = recording ? getFamilyVoiceReconciliationStorage() : null;
      if (recording) {
        await uploadFamilyVoiceSample(null, sampleAudioPath, recording.blob);
        if (reconciliationStorage) {
          rememberPendingFamilyVoiceUpload(reconciliationStorage, session.user.id, sampleAudioPath);
        }
      }
      let response: Response;
      try {
        response = await fetch(`/api/family/characters/${character.id}/voice`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sampleAudioPath,
            sampleDurationSeconds: recording ? Number(recording.durationSeconds.toFixed(3)) : selectedVoice?.sample_duration_seconds,
            consentVersion: FAMILY_VOICE_CONSENT_VERSION,
            reuseExisting: !recording,
            consentConfirmed: true,
          }),
        });
      } catch {
        throw new Error(
          "网络响应中断，声音可能仍在创建。请先关闭窗口并等待状态刷新，避免重复提交。",
        );
      }
      const body = (await response.json().catch(() => null)) as
        | {
            error?: string;
            cleanupSample?: boolean;
            status?: "processing" | "ready";
          }
        | null;
      if (!response.ok) {
        if (recording && body?.cleanupSample === true) {
          try {
            await removeFamilyVoiceSamples(null, [sampleAudioPath]);
            if (reconciliationStorage) {
              forgetPendingFamilyVoiceUpload(
                reconciliationStorage,
                session.user.id,
                sampleAudioPath,
              );
            }
          } catch {
            // Cleanup is best effort; never mask the explicit API failure.
          }
        }
        try {
          await refresh(session.user.id);
        } catch {
          // The enrollment error below is the actionable result for this dialog.
        }
        throw new Error(body?.error || "声音创建失败，请稍后重试。");
      }

      if (reconciliationStorage) {
        forgetPendingFamilyVoiceUpload(
          reconciliationStorage,
          session.user.id,
          sampleAudioPath,
        );
      }

      let refreshFailed = false;
      try {
        await refresh(session.user.id);
      } catch {
        refreshFailed = true;
      }
      setVoiceCharacter(null);
      setNotice(
        refreshFailed
          ? "录音已绑定，请刷新查看形象状态。"
          : `「${character.display_name}」的录音已绑定，生成绘本视频时将使用 MiMo 旁白。`,
      );
    } finally {
      setVoiceBusy(undefined);
    }
  }

  async function saveCrop(crop: FamilyImageCrop) {
    if (!session || !cropping) {
      throw new Error("裁剪状态已失效，请重新打开后再试");
    }
    const characterId = cropping.character.id;
    setBusy(characterId);
    setNotice("");
    try {
      await updateFamilyCharacter(null, session.user.id, characterId, {
        [cropping.image.field]: normalizeFamilyImageCrop(crop),
      });
      setCropping(null);
      await refresh(session.user.id);
    } catch (cause) {
      throw cause instanceof Error ? cause : new Error("裁剪保存失败");
    } finally {
      setBusy(undefined);
    }
  }

  if (!loadingSession && !session) {
    return <EmptyState title="登录已失效" action={<a href="/login?next=/me/characters">重新登录</a>} />;
  }

  if (loading) return <p role="status">正在读取预设形象…</p>;

  const groupNameById = new Map(groups.map(group => [group.id, group.name]));
  const ungroupedCount = items.filter(item => !item.group_id).length;
  const activeGroupName = activeGroup === ALL_GROUPS
    ? "全部形象"
    : activeGroup === UNGROUPED
      ? "未分组"
      : groupNameById.get(activeGroup) || "分组";
  const visibleItems = activeGroup === ALL_GROUPS
    ? items
    : items.filter(item => activeGroup === UNGROUPED ? !item.group_id : item.group_id === activeGroup);

  return (
    <main className={styles.library}>
      <PageHeader
        title="预设形象"
        description={voiceCloningEnabled
          ? "保存统一的角色形象，人物、动物或虚构角色都可以；不同故事复用同一张形象。人物还可录制经授权的旁白。"
          : "保存统一的角色形象，人物、动物或虚构角色都可以；不同故事复用同一张形象，保证每次长得一样。"}
        actions={<>
          <Button variant="secondary" onClick={() => setManagingGroups(true)} disabled={!profileId}>
            <FolderSimple /> 管理分组
          </Button>
          <Button onClick={() => setEditing("new")} disabled={!profileId}><Plus /> 添加形象</Button>
        </>}
      />
      {notice && <Toast tone="info" onClose={() => setNotice("")}>{notice}</Toast>}
      {!profileId ? <Button variant="secondary" onClick={() => window.location.reload()}>重新加载</Button> :
        !items.length && <EmptyState
          title="先建一个跨故事复用的形象"
          description="人物、恐龙、玩偶或任何虚构角色都可以。上传参考图并生成卡通形象后，不同故事都会沿用同一张脸。"
          icon={<ImageSquare size={36} />}
          action={<Button onClick={() => setEditing("new")}>添加第一个形象</Button>}
        />}
      {items.length ? <section className={styles.groups} aria-label="形象分组">
        <div className={styles.groupChips}>
          <button type="button" aria-pressed={activeGroup === ALL_GROUPS}
            className={activeGroup === ALL_GROUPS ? styles.groupChipActive : styles.groupChip}
            onClick={() => setActiveGroup(ALL_GROUPS)}>
            全部<small>{items.length}</small>
          </button>
          {ungroupedCount || activeGroup === UNGROUPED ? <button type="button"
            aria-pressed={activeGroup === UNGROUPED}
            className={activeGroup === UNGROUPED ? styles.groupChipActive : styles.groupChip}
            onClick={() => setActiveGroup(UNGROUPED)}>
            未分组<small>{ungroupedCount}</small>
          </button> : null}
          {groups.map(group => <button type="button" key={group.id}
            aria-pressed={activeGroup === group.id}
            className={activeGroup === group.id ? styles.groupChipActive : styles.groupChip}
            onClick={() => setActiveGroup(group.id)}>
            {group.name}<small>{group.character_count}</small>
          </button>)}
        </div>
        {activeGroup !== ALL_GROUPS && visibleItems.length ? <Button variant="ghost"
          className={styles.batchDelete}
          onClick={() => setBatchTarget({
            label: activeGroupName,
            groupId: activeGroup === UNGROUPED ? null : activeGroup,
            count: visibleItems.length,
          })}>
          <Trash /> 批量删除本组形象
        </Button> : null}
      </section> : null}
      <section className={styles.grid} aria-label="形象列表">
        {visibleItems.map((item) => {
          const imageSelection = getCharacterImageSelection(item);
          const image = imageSelection?.path;
          const generationCount = normalizeFamilyCharacterGenerationCount(
            item.canonical_generation_count,
          );
          const remainingGenerations = getRemainingFamilyCharacterGenerations(
            generationCount,
          );
          const voice = voicesByCharacterId[item.id];
          const canAuthorizeSaved = !!voice && canAuthorizeSavedRecording(voice);
          const readyVoiceLabel = voice?.target_model === FAMILY_VOICE_TARGET_MODEL
            ? "MiMo 真人旁白已就绪"
            : canAuthorizeSaved ? "旧录音需确认 MiMo 授权" : "请重新录制以使用 MiMo 旁白";
          const voiceProcessingStale =
            voice?.status === "processing" &&
            isFamilyVoiceProcessingStale(voice.updated_at);
          const canGenerateCartoon =
            Boolean(item.source_photo_path) && item.cartoonize !== false;
          return (
            <article className="family-card" key={item.id}>
              <div className="family-photo">
                {image ? (
                  <img
                    src={urls[image]}
                    alt={item.display_name}
                    style={getFamilyImageCropStyle(imageSelection?.crop)}
                  />
                ) : <span className={styles.monogram}>{Array.from(item.display_name)[0]}</span>}
                <span className={`family-status ${item.status}`}>
                  {getCharacterStatusLabel(item)}
                </span>
                <div className="family-photo-actions">
                  {imageSelection ? (
                    <button
                      type="button"
                      className="family-photo-action"
                      onClick={() => setCropping({ character: item, image: imageSelection })}
                      aria-label={`裁剪${item.display_name}的${imageSelection.label}`}
                      title={`裁剪${imageSelection.label}`}
                      disabled={busy === item.id || !urls[imageSelection.path]}
                    >
                      <Crop size={17} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="family-photo-action"
                    onClick={() => setEditing(item)}
                    aria-label={`编辑${item.display_name}`}
                    title="编辑形象"
                    disabled={busy === item.id}
                  >
                    <PencilSimple size={17} />
                  </button>
                  <button
                    type="button"
                    className="family-photo-action family-photo-delete"
                    onClick={() => void remove(item)}
                    aria-label={`删除${item.display_name}`}
                    title="删除形象"
                    disabled={busy === item.id}
                  >
                    <Trash size={17} />
                  </button>
                </div>
              </div>
              <div className="family-card-body">
                <p>{item.group_id ? groupNameById.get(item.group_id) || "分组" : "未分组"}</p>
                <h2>{item.display_name}</h2>
                <div className="family-description">
                  {item.description || "还没有补充形象特点"}
                </div>
                <small className="family-generation-meta">
                  {KIND_LABELS[item.kind]}
                  {item.source_photo_path ? item.cartoonize === false
                    ? " · 保留参考图"
                    : ` · 卡通化生成 ${generationCount}/${MAX_FAMILY_CHARACTER_GENERATIONS} 次`
                    : ""}
                </small>
                {item.error_message ? (
                  <small className="family-error">{item.error_message}</small>
                ) : null}
                {voice ? (
                  <small className={`family-voice-meta ${voice.status}`}>
                    {voice.status === "processing" ? (
                      <SpinnerGap size={15} />
                    ) : (
                      <Microphone size={15} />
                    )}
                    {voice.status === "ready"
                      ? readyVoiceLabel
                      : voice.status === "deleting"
                        ? "真人声音正在删除或等待重试"
                      : voice.status === "processing"
                        ? voiceProcessingStale
                          ? "声音创建已超时，可重新录制"
                          : "真人声音审核中"
                        : voice.error_message || "真人声音创建失败"}
                  </small>
                ) : null}
                {canGenerateCartoon ||
                (voiceCloningEnabled && item.kind === "person") ||
                voice ? (
                  <div className="family-actions">
                    {canGenerateCartoon ? (
                      <button
                        className="magic"
                        disabled={
                          busy === item.id ||
                          item.status === "processing" ||
                          remainingGenerations === 0
                        }
                        onClick={() => void generate(item.id)}
                      >
                        {busy === item.id ? <SpinnerGap className="spin" /> : <MagicWand />}
                        {remainingGenerations === 0
                          ? "已达 5 次上限"
                          : item.canonical_photo_path
                            ? `重新生成 · 剩 ${remainingGenerations} 次`
                            : `生成卡通形象 · 剩 ${remainingGenerations} 次`}
                      </button>
                    ) : null}
                    {voiceCloningEnabled && item.kind === "person" ? (
                      <button
                        type="button"
                        className="voice"
                        disabled={
                          busy === item.id ||
                          voiceBusy === item.id ||
                          voice?.status === "deleting" ||
                          (voice?.status === "processing" &&
                            !voiceProcessingStale)
                        }
                        onClick={() => setVoiceCharacter(item)}
                      >
                        {voiceBusy === item.id ||
                        (voice?.status === "processing" &&
                          !voiceProcessingStale) ? (
                          <SpinnerGap className="spin" />
                        ) : (
                          <Microphone />
                        )}
                        {voice?.status === "ready"
                          ? canAuthorizeSaved ? "授权 MiMo 配音" : "重新录制声音"
                          : voice?.status === "deleting"
                            ? "声音正在删除"
                          : voice?.status === "failed"
                            ? "重新创建声音"
                            : voice?.status === "processing"
                              ? voiceProcessingStale
                                ? "重新录制声音"
                                : "声音审核中"
                              : "创建声音"}
                      </button>
                    ) : null}
                    {voice ? (
                      <button
                        type="button"
                        className="voice family-voice-delete"
                        disabled={
                          busy === item.id || voiceBusy === item.id
                        }
                        onClick={() => void removeVoice(item)}
                      >
                        {voiceBusy === item.id ? (
                          <SpinnerGap className="spin" />
                        ) : (
                          <SpeakerSlash />
                        )}
                        {voice.status === "deleting"
                          ? "继续删除声音"
                          : "删除真人声音"}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
      </section>
      {activeGroup !== ALL_GROUPS && !visibleItems.length ? <EmptyState
        title="这个分组还没有形象"
        description="编辑任意形象并选择这个分组，或直接添加一个新的形象。"
        action={<Button onClick={() => setEditing("new")}>添加形象</Button>}
      /> : null}
      {editing ? (
        <CharacterDialog
          character={editing}
          groups={groups}
          busy={busy === "save"}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      ) : null}
      {managingGroups ? (
        <GroupManagerPanel
          groups={groups}
          onClose={() => setManagingGroups(false)}
          onChanged={async () => { if (session) await refresh(session.user.id); }}
        />
      ) : null}
      {batchTarget ? (
        <BatchDeleteDialog
          target={batchTarget}
          busy={busy === "batch-delete"}
          onClose={() => setBatchTarget(null)}
          onConfirm={removeGroupCharacters}
        />
      ) : null}
      {cropping && urls[cropping.image.path] ? (
        <CharacterImageCropDialog
          imageUrl={urls[cropping.image.path]}
          imageName={`${cropping.character.display_name}的${cropping.image.label}`}
          initialCrop={cropping.image.crop}
          busy={busy === cropping.character.id}
          onClose={() => setCropping(null)}
          onSave={saveCrop}
        />
      ) : null}
      {voiceCloningEnabled && voiceCharacter ? (
        <FamilyVoiceDialog
          characterName={voiceCharacter.display_name}
          busy={voiceBusy === voiceCharacter.id}
          canReuseSample={canReuseSample}
          hasExistingVoice={
            voicesByCharacterId[voiceCharacter.id]?.status === "ready"
          }
          onClose={() => setVoiceCharacter(null)}
          onCreate={createVoice}
        />
      ) : null}
    </main>
  );
}

function CharacterDialog({
  character,
  groups,
  busy,
  onClose,
  onSave,
}: {
  character: Character | "new";
  groups: FamilyCharacterGroup[];
  busy: boolean;
  onClose: () => void;
  onSave: (form: CharacterForm) => Promise<void>;
}) {
  const existing = character === "new" ? null : character;
  const [name, setName] = useState(existing?.display_name || "");
  const [groupId, setGroupId] = useState(existing?.group_id || "");
  const [kind, setKind] = useState<Character["kind"]>(existing?.kind ?? "person");
  const [description, setDescription] = useState(existing?.description || "");
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [cartoonize, setCartoonize] = useState(existing?.cartoonize ?? true);
  const [guardianConsentConfirmed, setGuardianConsentConfirmed] = useState(false);
  const [error, setError] = useState("");
  const needsGuardianConsent = Boolean(file) && kind === "person";
  const hasPhoto = Boolean(file || existing?.source_photo_path);
  const remainingGenerations = getRemainingFamilyCharacterGenerations(
    existing?.canonical_generation_count,
  );
  const needsNewCanonical = Boolean(
    hasPhoto && cartoonize && (file || !existing?.canonical_photo_path),
  );
  const cartoonLimitReached = needsNewCanonical && remainingGenerations === 0;
  const willGenerateCartoon = Boolean(
    needsNewCanonical && remainingGenerations > 0,
  );

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (needsGuardianConsent && !guardianConsentConfirmed) {
      setError("上传人物照片前，请勾选并确认你已获得本人或监护人的明确授权。");
      return;
    }
    if (cartoonLimitReached) {
      setError("这个形象已经用完 5 次卡通形象生成机会，请关闭卡通化后保存真实参考图。");
      return;
    }
    try {
      await onSave({
        name,
        groupId,
        kind,
        description,
        file,
        cartoonize,
        guardianConsentConfirmed,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败，请稍后重试");
    }
  }

  return (
    <AdaptivePanel title={existing ? "编辑形象" : "添加形象"} onClose={() => { if (!busy) onClose(); }}>
      <form className={styles.form} onSubmit={submit}>
        <label className="family-upload">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              setFile(event.target.files?.[0]);
              setGuardianConsentConfirmed(false);
            }}
          />
          {preview ? (
            <img src={preview} alt="参考图预览" />
          ) : (
            <>
              <Camera size={30} />
              <strong>上传正面参考图</strong>
              <small>可选 · JPG / PNG / WebP · 最大 8MB</small>
            </>
          )}
        </label>
        <div className="family-fields">
          <label className="wide">
            <span>名称</span>
            <input
              required
              maxLength={30}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：小恐龙阿宝"
            />
          </label>
          <label>
            <span>分组</span>
            <select value={groupId} onChange={(event) => setGroupId(event.target.value)}>
              <option value="">未分组</option>
              {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>
          <label>
            <span>类型</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as Character["kind"])}>
              <option value="person">人物</option>
              <option value="pet">动物或其他</option>
            </select>
          </label>
          <label className="wide">
            <span>形象特点（可选）</span>
            <textarea
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="例如：墨绿色小恐龙，背上有三排浅黄色圆刺，大眼睛，总是背着一个红色小书包……"
            />
          </label>
        </div>
        <p className="family-consent">分组用于把同一系列故事里的形象放在一起；删除分组不会删除形象。</p>
        {hasPhoto ? (
          <label className="family-cartoon-option">
            <input
              type="checkbox"
              checked={cartoonize}
              onChange={(event) => setCartoonize(event.target.checked)}
            />
            <span>
              <strong>{kind === "pet" ? "生成卡通角色形象" : "生成卡通绘本形象"}</strong>
              <small>
                根据参考图生成可跨故事复用的形象，每个形象最多生成 {MAX_FAMILY_CHARACTER_GENERATIONS} 次。
                {existing
                  ? ` 已使用 ${normalizeFamilyCharacterGenerationCount(existing.canonical_generation_count)}/${MAX_FAMILY_CHARACTER_GENERATIONS} 次。`
                  : ""}
              </small>
            </span>
          </label>
        ) : null}
        {cartoonLimitReached ? (
          <p className="family-dialog-error" role="status">
            已用完 5 次生成机会。关闭卡通化后，仍可保存并使用真实参考图。
          </p>
        ) : null}
        {needsGuardianConsent ? (
          <label className="family-consent-check">
            <input
              type="checkbox"
              checked={guardianConsentConfirmed}
              onChange={(event) => setGuardianConsentConfirmed(event.target.checked)}
            />
            <span>
              我确认自己是照片中的本人或其监护人，已获得明确授权，并同意将照片用于生成私密绘本形象。
            </span>
          </label>
        ) : (
          <p className="family-consent">参考图仅在明确授权后上传至私有空间。</p>
        )}
        {error ? <p className="family-dialog-error" role="alert">{error}</p> : null}
        <Button
          type="submit"
          disabled={
            busy ||
            !name.trim() ||
            cartoonLimitReached ||
            (needsGuardianConsent && !guardianConsentConfirmed)
          }
        >
          {busy ? (
            <><SpinnerGap className="spin" />正在保存</>
          ) : willGenerateCartoon ? (
            "保存并生成卡通形象"
          ) : (
            "保存形象"
          )}
        </Button>
      </form>
    </AdaptivePanel>
  );
}

function GroupManagerPanel({
  groups,
  onClose,
  onChanged,
}: {
  groups: FamilyCharacterGroup[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<FamilyCharacterGroup | null>(null);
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
      await onChanged();
      setNotice({ tone: "success", text: message });
    } catch (error) {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "操作失败，请稍后重试。",
      });
    } finally {
      setBusy(false);
    }
  }

  return <AdaptivePanel title="管理分组" onClose={onClose}>
    <p className={styles.hint}>分组用于把同一系列故事里的形象放在一起，例如「恐龙故事」。删除分组不会删除形象，它们会回到「未分组」。</p>
    <form className={styles.groupForm} onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        await createFamilyCharacterGroup(name);
        setName("");
      }, "已新建分组。");
    }}>
      <label>
        <span>新建分组</span>
        <input value={name} maxLength={20} placeholder="例如：恐龙故事"
          onChange={event => setName(event.target.value)} />
      </label>
      <Button type="submit" busy={busy} disabled={!name.trim()}>新建</Button>
    </form>
    {notice && <Toast tone={notice.tone} onClose={() => setNotice(undefined)}>{notice.text}</Toast>}
    {groups.length ? <ul className={styles.groupList} aria-label="形象分组">
      {groups.map(group => <li key={group.id} className={styles.groupItem}>
        {editing?.id === group.id
          ? <form className={styles.groupRename} onSubmit={event => {
            event.preventDefault();
            void run(() => renameFamilyCharacterGroup(group.id, editing.name), "已重命名分组。");
          }}>
            <input aria-label={`重命名分组 ${group.name}`} value={editing.name}
              maxLength={20} autoFocus
              onChange={event => setEditing({ id: group.id, name: event.target.value })} />
            <Button type="submit" busy={busy} disabled={!editing.name.trim()}>保存</Button>
            <Button variant="ghost" disabled={busy} aria-label="取消重命名" onClick={() => setEditing(null)}><X /></Button>
          </form>
          : confirming?.id === group.id
            ? <div className={styles.groupConfirm}>
              <p>删除「{group.name}」分组？{group.character_count > 0
                ? `${group.character_count} 个形象会回到未分组，形象本身不会删除。`
                : "这个分组下还没有形象。"}</p>
              <div className={styles.groupActions}>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirming(null)}>取消</Button>
                <Button variant="danger" busy={busy}
                  onClick={() => void run(() => deleteFamilyCharacterGroup(group.id), "已删除分组，形象已回到未分组。")}>确认删除</Button>
              </div>
            </div>
            : <>
              <span className={styles.groupName}>{group.name}<small>{group.character_count} 个形象</small></span>
              <div className={styles.groupActions}>
                <Button variant="ghost" disabled={busy}
                  aria-label={`重命名分组 ${group.name}`}
                  onClick={() => setEditing({ id: group.id, name: group.name })}><PencilSimple /></Button>
                <Button variant="ghost" disabled={busy}
                  aria-label={`删除分组 ${group.name}`}
                  onClick={() => setConfirming(group)}><Trash /></Button>
              </div>
            </>}
      </li>)}
    </ul> : <p className={styles.hint}>还没有分组，先在上方建一个。</p>}
  </AdaptivePanel>;
}

function BatchDeleteDialog({
  target,
  busy,
  onClose,
  onConfirm,
}: {
  target: { label: string; groupId: string | null; count: number };
  busy: boolean;
  onClose: () => void;
  onConfirm: (target: { groupId: string | null; count: number }) => Promise<void>;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState("");

  async function confirm() {
    setError("");
    try {
      await onConfirm({ groupId: target.groupId, count: target.count });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "批量删除失败");
    }
  }

  return <AdaptivePanel title="批量删除形象" onClose={() => { if (!busy) onClose(); }}>
    <div className={styles.batchDialog}>
      {step === 1 ? <>
        <p>即将删除「{target.label}」中的 <strong>{target.count}</strong> 个预设形象。</p>
        <p className={styles.hint}>会同时删除这些形象的参考图、卡通形象和已绑定的真人声音。分组本身会保留。</p>
        <p className={styles.dangerText}>此操作不可恢复，请确认没有其他故事仍在使用这些形象。</p>
      </> : <>
        <p className={styles.dangerText}>请再次确认：这 {target.count} 个形象将被永久删除，无法找回。</p>
      </>}
      {error ? <p className="family-dialog-error" role="alert">{error}</p> : null}
      <div className={styles.batchActions}>
        {step === 1 ? <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
          <Button variant="danger" onClick={() => setStep(2)}>继续</Button>
        </> : <>
          <Button variant="secondary" disabled={busy} onClick={() => setStep(1)}>返回</Button>
          <Button variant="danger" busy={busy} onClick={() => void confirm()}>
            确认删除 {target.count} 个形象
          </Button>
        </>}
      </div>
    </div>
  </AdaptivePanel>;
}
