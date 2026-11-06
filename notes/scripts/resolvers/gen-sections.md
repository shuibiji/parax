# gen-sections

## Purpose

`scripts/resolvers/gen-sections.ts`：按宿主生成分段指针、正文和索引。

genSection(ctx,id) 读取清单里的准确分段。Claude 返回安装后完整路径的 STOP/Read 指针，其他宿主内联 .tmpl 交主构建器继续替换占位。genSectionIndex 只给 Claude 展示自然语言触发条件和文件表，其他宿主为空。

清单保存在 `skills/<skill>/sections/manifest.json`，必需结构包含 `skill` 和 `sections`。`skill` 与所属 Skill 名一致；`sections` 是数组，每项包含四个非空字符串：`id` 用于准确查找分段，`file` 是生成后的分段文件名（如 `tests.md`，对应模板为 `tests.md.tmpl`），`title` 是分段标题，`trigger` 是自然语言触发条件。

## Flow

```text
SECTION
 ├─ 无 id → 抛错，结束
 └─ 有 id → 读取 manifest → 校验 skill、sections 和 id/file/title/trigger，确认 id/file 各自不重复且没有供机器判断的条件
           ├─ 找不到 id → 抛错，结束
           └─ 找到 → 确认所选分段的 .md.tmpl 存在且可读
                     ├─ Claude → 指针
                     └─ 其他宿主 → 完整模板去末尾空白，交主构建器继续替换占位
SECTION_INDEX
 ├─ 非 Claude → 空
 └─ Claude → 可选指定 Skill 或当前 Skill → 同样校验，并确认索引中的分段模板存在且可读 → 自然语言索引
清单缺失或非法、已引用的模板缺失、读取失败 → 抛错，构建失败；Claude 指针不免除模板检查
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 清单非法 | 拒绝而非猜测 | 检查 JSON 对象、skill 与所属 Skill 名匹配、sections 数组、id/file/title/trigger 四个非空字符串、重复 id/file、禁止 applies_when/required_for | 在单独的测试目录里放入格式错误的清单，确认构建报错 |
| 缺 id 或找不到 | 抛错 | genSection、findSection | 独立反例 |
| 缺少清单、引用的模板或模板不可读 | 校验失败时停止构建 | SECTION 的两宿主分支均先核对目标；Claude 索引核对列出的模板；非 Claude 空索引不读取 | 保留 manifest 声明但移除模板；分别核对 Claude 指针、其他宿主内联和 Claude 索引 |
| Claude 分段 | 不内联正文 | runtimeRootVar/skills/skill/sections/file 指针 | 准确路径、STOP、必须先读完整分段，不能凭记忆执行 |
| 其他宿主分段 | 内联原模板 | 读取 .tmpl，trimEnd | 正文和无指针 |
| 索引 | Claude 展示，其他为空 | 可选 skillArg 覆盖当前 Skill | 当前/指定/空索引 |

## Dependencies

各 Skill 的 skills/<skill>/sections/manifest.json 和 .md.tmpl；主构建器负责递归解析。

## Tests

`test/sections-resolver.test.ts`：清单校验、Claude 指针、其他宿主内联和索引各分支。
