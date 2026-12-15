# Design

## Context

动机见 `proposal.md`。现状约束：

- `Cast.tsx` 提供「AI 识别角色」按钮、从 `/api/family/characters` 拉取家庭角色一键加入、以及「临时角色」手填表单；`DraftCharacter` 为 `{ id, name, role, appearance?, familyCharacterId?, source: "story" | "library" | "manual" }`。
- `draft-illustration` 的 `selectFamilyReferences(userId, ids)` 只按 `familyCharacterId` 查家庭角色表，取 `source_photo_path` / `canonical_photo_path`。
- `image-generator` 的 `getPrivateFamilyReferenceImages` 从固定 bucket（`SUPABASE_FAMILY_ASSETS_BUCKET` 或 `family-photos`）按路径读参考图，`MAX_CPA_REFERENCE_IMAGES = 10`；提示词里的 `castLine` 只有文字约束。
- 角色上限 `DRAFT_CHARACTER_LIMIT = 6`，家庭角色图已有真实照片与卡通形象两条路径。

## Goals / Non-Goals

**Goals**
- 出场角色只来自故事正文的 AI 识别；草稿创建后自动跑一次，可手动重跑。
- 每个出场角色有一份参考形象（家庭库已有或按描述生成），生成页面插画时作为参考图传入。
- 参考形象可显式存为「我的角色」，随发布快照保留。
- 家庭角色身份与出场角色的对应由用户选定，不按名字自动匹配。

**Non-Goals**
- 不做多角度/多张参考形象（单张定妆照），不做参考图上传（草稿内只支持已有形象或生成）。
- 不做基于参考图的一致性校验/回测；不改变家庭角色生成（卡通化）流程本身。
- 不改故事正文的编辑与识别提示词主体（仅复用识别逻辑）。

## Decisions

### D1 · 角色识别的复用与自动触发
把 `character-recognition` 路由里的「从故事正文识别角色」抽成可复用的服务端函数，路由与草稿创建链路共用。草稿创建成功后（新建；从绘本派生已有角色则跳过），若角色为空且内页正文非空，则执行一次识别并写入草稿。识别失败 MUST NOT 阻塞草稿创建，角色保持为空，界面提供手动重跑。自动识别在创建请求内同步执行（创建链路本就在等 AI），不新增后台任务。

### D2 · 参考形象的数据表示
`DraftCharacter` 增加 `referenceImage?: { bucket: string; path: string; source: "library" | "generated" }`。绑定家庭角色时保留 `familyCharacterId`，生成时沿用现有家庭表解析；按描述生成时写入新 bucket `character-references`（路径 `<userId>/<draftId>/<charId>.webp`）。该字段随 `drafts.characters` JSON 存储，无需 SQL 迁移；发布时随 `characters_snapshot` 保留，`from-book` 派生草稿复制。

### D3 · 参考形象生成
新增服务端路由按 `{ draftId, characterId }` 生成参考图：用该角色 `name/role/appearance` 加草稿 `style` 组定妆照提示词，调用 `generateIllustration`（竖版比例、单角色、简洁背景），结果写入 `character-references` 并更新该角色 `referenceImage`。首版同步返回（与现有家庭角色卡通化接口一致，界面展示生成中状态）；后续可平移到后台任务而不改变外部行为。`appearance` 为空时用名称+身份兜底描述。

### D4 · 绑定家庭角色只作形象来源
从「我的角色」选择条目只给当前出场角色写 `familyCharacterId` 与 `referenceImage(source: "library")`，不新增出场角色，不改家庭角色表。生成时走现有 `selectFamilyReferences` 取家庭图；草稿角色用生成的参考图时走新 bucket。

### D5 · 参考图装配扩展到草稿角色
`selectFamilyReferences` 扩展为收集两类参考：绑定家庭角色的（现有逻辑）与携带生成参考图的草稿角色。`FamilyCharacterInput` 增加可选 `referenceBucket`，`getPrivateFamilyReferenceImages` 改为按条目 bucket 读取（默认 `family-photos`）；每角色最多 1 张参考图，6 个角色不会触发 10 张上限。提示词 `castLine` 保留 `appearance` 文本并注明存在参考图。

### D6 · 存为「我的角色」
显式动作，由前端调用新服务端函数：以参考形象作为新家庭角色的形象图创建一条「我的角色」（按现有语义写 `source_photo_path`，`cartoonize=false`，避免再次卡通化；名称取角色名、关系按 role 映射、描述取 appearance）。未点击保存不写入。需要绕过现有仅支持上传文件的家庭角色创建路径，或在其上增加「从已有媒体引用创建」的分支。

### D7 · 重跑识别的合并规则
按名字归一化匹配：同名保留原角色对象及其 `referenceImage`/`familyCharacterId`；正文新增角色加入；正文已不存在的角色移除。旧草稿里已有的 `source: "manual" | "library"` 角色不做强制清理，仅在重跑识别时按上述规则处理。

## Risks / Trade-offs

- [参考图生成额外成本与延迟] → 每角色一张、按需生成；候选结果可重试；家庭已有角色直接复用零成本。
- [自动识别拖慢草稿创建] → 只在无角色且有正文时跑一次；失败不阻塞并允许重跑。
- [参考图与页面风格不一致] → 生成参考图时带入草稿 `style` 偏好，页面生成再按它做参考；可重生成。
- [绑定错家庭角色] → 由用户显式选择，不自动同名匹配；可随时解绑/更换。
- [旧草稿数据形态差异] → 读取时字段一律可选，缺失视为未定形象。

## Migration Plan

1. 新增可选字段与新媒体 bucket，无破坏性 schema 变更。
2. 旧草稿角色保持不变；界面不再提供手工添加入口。
3. 回滚：新字段可忽略，旧角色数据仍可读取。

## Open Questions

- 未定形象时的提示文案与是否阻止生成已定为「提示不阻止」；若后续要改为阻断，仅涉及前端校验。
- 参考图尺寸与背景模板的具体提示词细节属实现层，可在任务中调整。
