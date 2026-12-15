# Tasks

## 1. 数据与模型

- [x] 1.1 `DraftCharacter` 增加 `referenceImage?: { bucket, path, source }`，保留 `familyCharacterId`；单测验证不含该字段的旧 JSON 正常解析
- [x] 1.2 媒体存储新增 `character-references` bucket；单测验证读写往返与路径安全
- [x] 1.3 发布快照与 `from-book` 派生保留角色参考形象；测试验证发布后 `characters_snapshot` 含引用、派生草稿沿用

## 2. 出场角色只来自识别

- [x] 2.1 把「从故事正文识别角色」从 `character-recognition` 路由抽成可复用服务端函数，路由与草稿创建链路共用；单测验证返回结构
- [x] 2.2 草稿创建后自动识别一次（仅当角色为空且内页正文非空），失败不阻塞创建；测试覆盖自动写入与失败路径
- [x] 2.3 移除 `Cast` 的手工添加入口（临时角色表单、家庭角色加入按钮），保留移除角色与重跑识别；验收界面无手工添加入口
- [x] 2.4 重跑识别按名字归一化合并：同名保留 `referenceImage`/`familyCharacterId`，新增角色加入，消失角色移除；单测覆盖

## 3. 参考形象配置

- [x] 3.1 角色页签每个出场角色提供「用我的角色」绑定与「按描述生成参考图」两个动作，展示参考形象缩略图与来源；验收操作只影响当前角色
- [x] 3.2 新增参考形象生成路由：按角色 name/role/appearance + 草稿 style 生成竖版定妆照并写入 `character-references`，更新角色 `referenceImage`；测试或验收生成成功后角色带图
- [x] 3.3 实现「保存为我的角色」：显式创建带参考形象的家庭角色，未保存不写入；测试验证保存前后「我的角色」数量
- [x] 3.4 角色页签移除旧的「家庭角色/临时角色」两模块并更新交互文案；验收页面只呈现出场角色清单与行内动作

## 4. 生图参考装配

- [x] 4.1 扩展 `selectFamilyReferences`：除绑定家庭角色外，收集草稿角色 `referenceImage`；单测验证参考条目包含草稿角色
- [x] 4.2 `image-generator` 参考图加载支持逐条目 bucket（默认 `family-photos`）；单测验证默认与自定义 bucket 路径
- [x] 4.3 生成页面前检查未定形象角色并给出提示，仍允许继续生成；验收提示出现且可继续
- [x] 4.4 生成提示词 `castLine` 保留角色外观文字并体现参考图存在；单测验证提示词包含角色与参考标注

## 5. 集成验证

- [x] 5.1 运行 `npx tsc --noEmit`，结果零错误
- [x] 5.2 运行 `pnpm test`，无新增失败（706 passed；仅既有 Windows 权限用例 temporary-story-asset-store 失败）
- [ ] 5.3 端到端验收：新建草稿自动识别角色 → 为角色绑定或生成参考形象 → 生成页面插画时携带参考图
- [x] 5.4 检查 `git diff` 仅包含本变更相关文件，无越界改动
