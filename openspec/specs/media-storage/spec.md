# media-storage Specification

## Purpose
定义媒体字节在本地磁盘上的存储契约：路径组织、鉴权读取、删除级联与路径安全，替代原有的对象存储服务。

## Requirements

### Requirement: Local media storage

媒体字节 SHALL 存储在本地媒体目录中，并按原有 bucket 语义划分一级子目录；每次写入返回一个可再次取回的稳定引用。

#### Scenario: Upload then download round-trips

- **WHEN** 写入一份 WebP 媒体并以返回的引用读取
- **THEN** 读回的字节与写入内容完全一致，且 MIME 类型保持不变

#### Scenario: References are stable across restarts

- **WHEN** 重启容器后使用同一引用读取
- **THEN** 内容仍可取回，引用无需重新签发

### Requirement: Authorized media access

媒体 MUST 只能通过应用路由读取，且读取前必须校验请求者对所属资源的访问权限。私有媒体不得通过静态目录直接暴露。

#### Scenario: Anonymous read is rejected

- **WHEN** 未携带有效会话请求他人绘本的图片
- **THEN** 响应为 404 或 401，且不返回字节

#### Scenario: Owner reads own media

- **WHEN** 绘本所有者携带有效会话请求该绘本的图片
- **THEN** 返回图片字节与正确的内容类型

### Requirement: Deletion leaves no orphans

删除绘本或资产 MUST 同时移除其媒体文件；重复删除 MUST 保持幂等。

#### Scenario: Deleting a story removes its files

- **WHEN** 删除一本已生成绘本
- **THEN** 该绘本在媒体目录下的文件全部消失，且再次删除不报错

### Requirement: Path traversal protection

媒体引用 MUST 被限制在媒体目录内；包含父目录跳转或绝对路径的引用 MUST 被拒绝。

#### Scenario: Traversal attempt is rejected

- **WHEN** 请求一个包含 `../` 的媒体引用
- **THEN** 请求被拒绝，且不读取媒体目录之外的任何文件

### Requirement: Temporary assets are first-class on single instance

单实例部署下，临时生成资产 SHALL 视为可用的持久后端，不再因为"非共享"而判定为未就绪。该判定 MUST 在代码中记录其前提为单实例。

#### Scenario: Illustration endpoint serves after generation

- **WHEN** 登录用户在单实例部署中请求某页插图
- **THEN** 接口返回 202 或 200，不因存储后端判定返回 503
