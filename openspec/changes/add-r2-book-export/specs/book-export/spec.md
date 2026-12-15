# Spec Delta

## Purpose

定义 StoryBloom 已发布绘本的导出契约：本地完整 ZIP 的组成，以及发布到 R2 的阅读包格式、上传顺序和与阅读器索引的边界。

## ADDED Requirements

### Requirement: R2 reader package separates metadata, cover, and inner images

R2 阅读包 MUST 上传到 `<directory>/pictures/<bookId>/`，包含 `book.json`、`cover.webp` 和逐张内页图片（`page-01.webp`、`page-02.webp`…）。`book.json` MUST 包含 `id`、`title`、`summary`、`format`、`cover`、`pages`，其中 `format` MUST 固定为 `"images"`，`pages` 只包含内页，`page` 从 1 以后按阅读顺序编号，每页包含 `kind`、`page`、`text`、`image`，`image` 引用同目录下的图片文件名；页面没有图片时 `image` MUST 为 `null`。内页图片 MUST NOT 打包成 `images.zip` 或其他压缩包；封面 MUST 单独为 `cover.webp`；封底 MUST 不进入该包。

#### Scenario: R2 package contains cover, one object per inner page and book.json

- **WHEN** 绘本所有者把自己的一本已发布绘本发布到 R2
- **THEN** `<directory>/pictures/<bookId>/` 下存在 `book.json`、`cover.webp` 和每张内页图片各一个对象
- **THEN** 该目录不包含 `images.zip`、`characters.json` 或其他额外文件

#### Scenario: book.json only lists inner pages

- **WHEN** 检查 R2 阅读包中的 `book.json`
- **THEN** `format` 为 `"images"`，`pages` 只包含 `kind` 为 `inner` 的页面，`page` 从 1 开始
- **THEN** `book.json` 不包含封面页或封底页

#### Scenario: inner images are uploaded as individual files

- **WHEN** 检查 R2 阅读包中的图片对象
- **THEN** 内页图片按 `pages[].image` 的文件名逐张上传，不包含 `cover.webp`、`back.webp` 或任何压缩包

#### Scenario: page without image

- **WHEN** 某个内页没有图片
- **THEN** `book.json` 中该页的 `image` 为 `null`
- **THEN** R2 上不包含该页的图片对象

### Requirement: Manual ZIP export is a complete structured package

用户手动导出已发布绘本时，系统 MUST 生成完整 ZIP，包含 `book.json`、`characters.json`、`cover.webp`、全部内页图片和 `back.webp`。完整 ZIP 的 `book.json` MUST 包含封面、内页、封底全部页，并使用与 R2 阅读包相同的书级字段（含 `format: "images"`）与页面字段。ZIP MUST NOT 包含 `story.txt`。

#### Scenario: Full export contains all JSON and images

- **WHEN** 用户导出自己的一本已发布绘本
- **THEN** ZIP 中包含 `book.json`、`characters.json`、`cover.webp`、全部内页图片和 `back.webp`
- **THEN** `book.json` 的 `pages` 包含封面、内页和封底全部页

#### Scenario: story text file is no longer exported

- **WHEN** 检查手动导出的完整 ZIP
- **THEN** 不存在 `story.txt`

#### Scenario: existing export access control is preserved

- **WHEN** 非绘本所有者请求手动导出接口
- **THEN** 请求被拒绝，不返回该绘本的内容

### Requirement: R2 publication is owner-scoped

已发布绘本的所有者 MUST 能在绘本阅读页触发该绘本的 R2 发布；服务端 MUST 校验请求用户拥有该绘本。未登录、非所有者以及仅携带管理员会话的请求 MUST 被拒绝。R2 存储配置仍只能由管理员修改。

#### Scenario: owner publishes from the reader page

- **WHEN** 绘本所有者打开自己的已发布绘本并点击「发布到 R2」
- **THEN** 服务端按导出契约生成并上传阅读包
- **THEN** 页面显示发布成功或明确的失败原因

#### Scenario: non-owner or admin-only session cannot publish

- **WHEN** 未登录请求、其他用户或仅管理员会话调用绘本的 R2 导出接口
- **THEN** 请求被拒绝，不产生任何 R2 上传

### Requirement: R2 publication writes in commit order and has failure semantics

R2 发布 MUST 按 `cover.webp`、全部内页图片（阅读顺序）、`book.json` 的顺序串行上传。封面或任一内页图片上传失败时 MUST NOT 上传 `book.json`。同一本书重复发布 MUST 覆盖同名对象并保持幂等。发布失败时 MUST 返回明确错误。

#### Scenario: successful upload order

- **WHEN** 绘本所有者发布一本绘本到 R2
- **THEN** 上传顺序为 `cover.webp`、各内页图片、`book.json`
- **THEN** 只有全部对象都成功后发布才报告成功

#### Scenario: earlier upload fails before commit

- **WHEN** 某张内页图片上传失败
- **THEN** 本次发布不上传 `book.json`
- **THEN** 接口返回错误

#### Scenario: repeated publication overwrites idempotently

- **WHEN** 同一本已发布绘本再次发布到 R2
- **THEN** 全部对象使用相同的 key 被覆盖，不产生额外的书名或版本目录

### Requirement: StoryBloom does not own the reader index

StoryBloom SHALL NOT 生成或写入阅读器使用的 `index.json`，SHALL NOT 发送 Webhook，也 SHALL NOT 消费 R2 对象事件。R2 发布只负责上传阅读包本身的对象：封面、内页图片与 `book.json`。

#### Scenario: publication does not write reader index

- **WHEN** 检查一次 R2 发布的写入集合
- **THEN** 只出现 `<directory>/pictures/<bookId>/cover.webp`、`pages[].image` 对应的内页图片和 `book.json`
- **THEN** 不出现 `<directory>/index.json` 或其他阅读器索引文件

### Requirement: R2 export is optional and isolated

R2 未配置或上传失败 MUST NOT 影响阅读、绘本发布、手动 ZIP 导出与 PDF 导出；绘本所有者发起 R2 导出时 MUST 收到明确错误。

#### Scenario: R2 is not configured

- **WHEN** 绘本所有者未配置 R2 时尝试发布到 R2
- **THEN** 返回明确的未配置错误
- **THEN** 阅读、发布、手动 ZIP 导出和 PDF 导出仍可正常使用

#### Scenario: R2 upload fails

- **WHEN** R2 凭证或网络导致上传失败
- **THEN** 本次 R2 发布返回错误
- **THEN** 已发布绘本和本地媒体数据保持不变
