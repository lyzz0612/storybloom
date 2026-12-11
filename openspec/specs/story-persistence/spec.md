# story-persistence Specification

## Purpose
定义绘本与资产的持久化契约：单一数据源、生成即入库、删除级联、重启一致性，以及不再依赖外部托管存储服务。

## Requirements

### Requirement: SQLite is the single source of truth

绘本正文、资产清单与用户级数据 MUST 持久化在同一个 SQLite 数据库中；系统 SHALL NOT 依赖浏览器本地副本或第二个数据库来保证可读性。

#### Scenario: Story is readable from any browser

- **WHEN** 用户在一台设备生成绘本，然后在另一台设备登录并打开「我的绘本」
- **THEN** 该书出现在列表中且可完整阅读

#### Scenario: No browser-side sync required

- **WHEN** 生成完成后立即关闭浏览器
- **THEN** 下次登录仍能看到该书，不依赖浏览器端补传

### Requirement: Generation persists on completion

生成流程 MUST 在绘本完成时写入数据库与媒体目录，使结果在请求结束后立即可查。

#### Scenario: Completed story is queryable

- **WHEN** 一次生成返回成功
- **THEN** 数据库中立即存在对应记录，且其页面图片引用可在媒体目录找到

### Requirement: Deletion is cascading and consistent

删除绘本 MUST 原子地移除资产清单及其媒体文件；任一环节失败时 MUST 保留可重试的一致性状态，不得留下无法定位的孤儿文件。

#### Scenario: Delete removes record and files

- **WHEN** 删除一本绘本
- **THEN** 数据库记录、资产清单行与媒体文件同时消失

### Requirement: Restart consistency

数据库 MUST 在进程异常退出后保持可读，且已完成的数据不丢失。

#### Scenario: Unclean shutdown recovers

- **WHEN** 进程被强制终止后重新启动
- **THEN** 数据库可正常打开，已完成的绘本仍可读

### Requirement: No external persistence services at runtime

运行期 MUST NOT 需要 Supabase、Upstash 或任何外部存储/缓存服务；在这些服务完全不可达的环境下，生成与阅读 MUST 仍可工作。

#### Scenario: Runs without external services

- **WHEN** 在没有配置任何外部存储或缓存凭据的环境启动并生成一本绘本
- **THEN** 生成与阅读均成功完成
