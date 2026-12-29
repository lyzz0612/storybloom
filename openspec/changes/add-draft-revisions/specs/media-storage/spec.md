# Spec Delta

## MODIFIED Requirements

### Requirement: Deletion leaves no orphans

删除绘本或资产 MUST 同时移除其媒体文件；重复删除 MUST 保持幂等。系统 MUST 另行回收草稿目录中已超过保留期且不再被任何当前页面引用的孤儿文件，且不得扫描或删除其他 bucket 的文件。

#### Scenario: Deleting a story removes its files

- **WHEN** 删除一本已生成绘本
- **THEN** 该绘本在媒体目录下的文件全部消失，且再次删除不报错

#### Scenario: 超龄孤儿被回收

- **WHEN** `drafts` bucket 中一个文件未被任何 `draft_pages.image_url` 引用且 mtime 早于保留截止时刻
- **THEN** 下轮扫描删除该文件并记录扫描结果

#### Scenario: 引用与新文件受到保护

- **WHEN** 文件仍被当前页面引用，或文件 mtime 晚于保留截止时刻
- **THEN** 扫描保留该文件

#### Scenario: 单文件失败不中断扫描

- **WHEN** 删除一个候选文件失败
- **THEN** 系统记录错误并继续处理其余候选
