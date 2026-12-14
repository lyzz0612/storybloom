# Spec Delta

## MODIFIED Requirements

### Requirement: SQLite is the single source of truth

灵感、故事、草稿、绘本的正文、分镜、页面与资产清单，以及全部用户级数据 MUST 持久化在同一个 SQLite 数据库中；系统 SHALL NOT 依赖浏览器本地副本或第二个数据库来保证可读性。

#### Scenario: Story is readable from any browser

- **WHEN** 用户在一台设备生成绘本，然后在另一台设备登录并打开「我的绘本」
- **THEN** 该书出现在列表中且可完整阅读

#### Scenario: No browser-side sync required

- **WHEN** 生成完成后立即关闭浏览器
- **THEN** 下次登录仍能看到该书，不依赖浏览器端补传

#### Scenario: Stories and drafts survive a browser change

- **WHEN** 用户在一台设备保存故事与草稿后改用另一台设备登录
- **THEN** 该用户的故事与草稿均出现在列表中并可继续编辑

#### Scenario: Clearing browser storage keeps content

- **WHEN** 用户清空当前浏览器站点数据后重新登录
- **THEN** 灵感、故事、草稿与绘本数量与清空之前一致
