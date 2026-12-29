# Spec Delta

## Purpose

定义草稿版本的内容边界、建版时机、去重、命名与保留策略，以及恢复对文字、样式、插画和角色的确切影响。

## ADDED Requirements

### Requirement: 当前页面与冻结版本分离

草稿 MUST 将包含插画状态的当前页面与不可变的修订快照分开保存。自动保存 MUST 只更新当前页面和草稿设置，不得原地改写任何修订。

#### Scenario: 连续打字不产生修订

- **WHEN** 用户修改页面文字并等待自动保存
- **THEN** 重新打开草稿可看到新文字
- **AND** 既有修订的编号、内容与页数保持不变

#### Scenario: 历史版本不包含插画字段

- **WHEN** 系统写入或读取一个修订
- **THEN** 修订页面不包含 imageUrl、imageStatus、imageJobId、imageStartedAt 或 imageError

### Requirement: 操作节点自动建版并去重

系统 MUST 在切页、失焦、开始生图、发布、重建分镜和恢复时建立版本边界。除恢复外，若当前文字、描述、页面角色和样式与最新修订相同，MUST 复用最新修订而非追加重复版本。

#### Scenario: 切页保存有意义的编辑

- **WHEN** 用户修改文字后切换到另一页
- **THEN** 修改后的内容形成一个新修订

#### Scenario: 未修改的重复操作不堆版本

- **WHEN** 用户未修改内容便重复切页或 MCP 重复请求 snapshot
- **THEN** 返回已有修订且 created 为 false

### Requirement: 修订包含文字与整本样式

新修订 MUST 保存标题、画风、版式主题、封面简介、ISBN、封面与封底样式，以及每页文字、画面描述和角色选择。角色清单及其参考图 MUST NOT 进入修订 meta。

#### Scenario: 样式与文字同版恢复

- **WHEN** 用户恢复一个带 meta 的旧修订
- **THEN** 页面文字与上述整本样式回到该修订的值

#### Scenario: 旧修订半恢复

- **WHEN** 用户恢复升级前没有 meta 的修订
- **THEN** 只恢复页面内容并沿用当前样式
- **AND** 界面说明该版本只含页面内容

### Requirement: 恢复追加版本且不回滚插画

恢复 MUST 追加一个新修订，不得改写或删除源修订。新当前页面的插画 MUST 按稳定 page id 从当前页面继承；不存在的页面保持无图。页面角色选择 MUST 按当前角色清单过滤。

#### Scenario: 恢复文字但保留当前插画

- **WHEN** 一个仍有相同 page id 的页面已有当前插画并恢复旧文字
- **THEN** 新当前页面使用旧文字和当前插画
- **AND** 历史中出现一个不带 label/pinned 继承的新修订

### Requirement: 版本可命名、钉住与删除

用户和 MCP MUST 能建立带名称的手动版本、修改名称、钉住或取消钉住，并删除非当前修订。名称去首尾空白后 MUST 不超过 20 字，空名称回落为默认版本号。

#### Scenario: 当前版本不可删除

- **WHEN** 请求删除当前最新修订
- **THEN** 操作被拒绝且当前内容不变

#### Scenario: MCP 删除需要确认

- **WHEN** MCP delete_revision 未携带指定 confirmation
- **THEN** 删除被拒绝

### Requirement: 自动版与钉住版分别保留

系统 MUST 保留最近 20 个未钉住修订，并保留最多 50 个钉住修订；钉住修订 MUST NOT 占用自动版名额或被区间清理误删。

#### Scenario: 自动窗口滚动保留钉住版

- **WHEN** 钉住一个旧版后继续建立超过 20 个自动版
- **THEN** 钉住版仍存在
- **AND** 未钉住版仅保留最近 20 个

### Requirement: 版本接口与 MCP 默认使用摘要

草稿列表和打开响应 MUST 使用修订摘要而非全部页面快照；单版全文 MUST 通过独立读取获得。MCP `get` 默认不含修订，`list_revisions` 默认只返回摘要。

#### Scenario: 自动保存响应瘦身

- **WHEN** 浏览器 PATCH 自动保存草稿
- **THEN** 响应只确认保存成功，不返回草稿与修订历史

#### Scenario: 按需读取单版全文

- **WHEN** 用户展开一个修订或 MCP 调用 get_revision
- **THEN** 只返回该修订的 meta 与页面内容
