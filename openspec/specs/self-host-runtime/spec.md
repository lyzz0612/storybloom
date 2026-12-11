# self-host-runtime Specification

## Purpose
定义本部署的运行形态：单容器、可写数据目录、健康检查与持久化前提，使应用在没有托管平台能力的前提下仍可稳定运行。

## Requirements

### Requirement: Single-container runtime

系统 SHALL 以单个 Next.js 进程在容器内运行，以非 root 用户启动，并暴露健康检查端点供编排探活。

#### Scenario: Container becomes healthy

- **WHEN** 容器启动完成
- **THEN** `GET /api/health` 返回 200，且进程以非 root 用户运行

#### Scenario: Health check reports storage readiness

- **WHEN** 数据目录不可写
- **THEN** `GET /api/health` 返回非 200 并指出不可写的数据目录

### Requirement: Data directory layout

所有可变数据 MUST 落在编排目录下的子目录中，不使用 Docker named volume，便于直接查看、备份与迁移。

#### Scenario: Layout is inspectable on host

- **WHEN** 容器写入一本绘本
- **THEN** 宿主机的 `./data/media/` 下出现对应文件，`./data/db/` 下存在数据库文件

### Requirement: Restart preserves data

容器重启 MUST 不丢失已持久化的媒体与数据。

#### Scenario: Media survives restart

- **WHEN** 已完成一本绘本后重启容器
- **THEN** 该绘本的图片仍可读，且不出现 404

### Requirement: Single replica constraint

部署 SHALL 以单副本运行；启动时若检测到同数据目录被另一个进程占用，MUST 拒绝启动并给出明确错误。

#### Scenario: Second instance refuses to start

- **WHEN** 在已有一个实例持有数据目录锁的情况下再启动一个实例
- **THEN** 新实例以非 0 退出并说明单副本约束
