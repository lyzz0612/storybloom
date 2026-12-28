# Spec Delta

## Purpose

在既有媒体存储契约之上补充「废弃媒体回收」：草稿插画会被反复重画，旧文件不再被引用后必须能在有限时间内自动消失，同时不能误删仍在使用中的文件或其他业务域的媒体。

## MODIFIED Requirements

### Requirement: Local media storage

媒体字节 SHALL 存储在本地媒体目录中，并按原有 bucket 语义划分一级子目录；每次写入返回一个可再次取回的稳定引用。该引用只保证在「被当前页面引用」或「处于保留期内」时可取回，不随草稿版本历史变化。

#### Scenario: Upload then download round-trips

- **WHEN** 写入一份 WebP 媒体并以返回的引用读取
- **THEN** 读回的字节与写入内容完全一致，且 MIME 类型保持不变

#### Scenario: References are stable across restarts

- **WHEN** 重启容器后使用同一引用读取
- **THEN** 内容仍可取回，引用无需重新签发

#### Scenario: 被替换的引用只在保留期内有效

- **WHEN** 某一页的插画被重新生成后，原引用在保留期外被请求
- **THEN** 响应为未找到
- **AND** 该页展示的是新插画，不需要旧引用

## ADDED Requirements

### Requirement: 废弃媒体按引用与年龄回收

系统 MUST 周期性回收草稿插画 bucket 中「不再被任何草稿页面引用」且「写入时间早于保留期」的文件。回收 MUST NOT 删除仍被引用的文件、MUST NOT 处理草稿以外的 bucket、MUST NOT 因单个文件失败而中断整轮回收。保留期 MUST 可配置（见 `admin-console`）。

#### Scenario: 重画后的旧插画最终消失

- **WHEN** 某一页的插画被重新生成且在保留期内没有任何页面再引用旧文件
- **THEN** 保留期过后旧文件被删除
- **AND** 该页仍可正常显示新插画

#### Scenario: 引用中的文件永不删除

- **WHEN** 某个插画文件仍被某个草稿页面引用
- **THEN** 无论其写入时间多早都不会被删除

#### Scenario: 生成中刚写入的文件受保护

- **WHEN** 一份插画已写入磁盘但尚未提交为该页的当前插画
- **THEN** 因为写入时间在保留期内，它不会被回收

#### Scenario: 其他业务域的媒体不受影响

- **WHEN** 回收任务运行
- **THEN** 已发布绘本、故事配图与角色参考图所在目录不被扫描或删除

#### Scenario: 单个文件失败不中断

- **WHEN** 删除某个文件时发生错误
- **THEN** 该错误被记录
- **AND** 其余文件继续处理
