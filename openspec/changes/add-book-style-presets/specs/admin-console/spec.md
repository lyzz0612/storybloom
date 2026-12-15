# Spec Delta

## ADDED Requirements

### Requirement: Admin manages style presets and label

管理员 MUST 能在后台「样式」分区查看、新增、编辑、删除画风预设与版式预设，并编辑主标签与封底副标签；保存后的修改 MUST 无需重启即对后续草稿渲染与生成生效。非管理员对样式管理接口的请求 MUST 被拒绝。

#### Scenario: Saved preset applies immediately

- **WHEN** 管理员在样式页修改一个预设并保存
- **THEN** 重新打开页面显示新值，且随后对使用该预设的草稿进行的渲染与生成使用新值

#### Scenario: Non-admin cannot manage styles

- **WHEN** 普通用户或未登录请求样式预设或标签的管理接口
- **THEN** 响应为未授权，且预设与标签保持不变

#### Scenario: Three style tabs are editable

- **WHEN** 管理员打开后台样式页
- **THEN** 可在画风预设、版式预设、标签三个页签间切换，并分别完成新增或编辑保存

#### Scenario: Label edit is persisted

- **WHEN** 管理员修改主标签或封底副标签并保存
- **THEN** 刷新页面后仍显示保存的值

#### Scenario: Built-in preset can be restored

- **WHEN** 管理员在编辑一个内置预设时选择恢复内置默认
- **THEN** 该预设回到内置初始内容，其他预设不受影响
