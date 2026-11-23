# gen-sections

## Purpose

`scripts/resolvers/gen-sections.ts`：按宿主生成分段指针、正文和索引。

genSection(ctx,id) 读取清单里的准确分段。Claude 返回安装后完整路径的 STOP/Read 指针，其他宿主内联 .tmpl 交主构建器继续替换占位。genSectionIndex 只给 Claude 展示自然语言触发条件和文件表，其他宿主为空。省略 `ctx.hostName` 时，两个入口都按 Claude 处理。

清单保存在 `skills/<skill>/sections/manifest.json`，必需结构包含 `skill` 和 `sections`。`skill` 与所属 Skill 名一致；`sections` 是数组，每项包含四个非空字符串：`id` 用于准确查找分段，`file` 是生成后的分段文件名（如 `tests.md`，对应模板为 `tests.md.tmpl`），`title` 是分段标题，`trigger` 描述即将执行的步骤：同一段文字既接在指针的 `Before` 后面，也显示在索引的 `When` 栏。生成索引时，触发语中的竖线按 Markdown 表格规则转义，使分段路径留在第二列；指针沿用清单原文。

## Flow

```text
两个入口省略 ctx.hostName 时，都走图中的 Claude 分支。

SECTION
 ├─ 无 id → 抛错，结束
 └─ 有 id → 读取 manifest → 校验 skill、sections 和 id/file/title/trigger，确认 id/file 各自不重复且没有供机器判断的条件
           ├─ 找不到 id → 抛错，结束
           └─ 找到 → 确认所选分段的 .md.tmpl 存在且可读
                     ├─ Claude → 指针
                     └─ 其他宿主 → 完整模板去末尾空白，交主构建器继续替换占位
SECTION_INDEX
 ├─ 非 Claude → 空
 └─ Claude → 读取指定 Skill 或当前 Skill 的清单，校验清单并确认所列模板可读
           ├─ 当前 Skill → 索引使用 sections/<file>
           └─ 其他 Skill → 索引使用 <runtimeRootVar>/skills/<目标 Skill>/sections/<file>
清单读取或 JSON 解析失败 → 报清单路径和原始错误原因，构建失败
清单结构非法、引用的模板缺失或不可读 → 抛错，构建失败；Claude 指针同样检查模板
```

## Branches

表中的 Claude 分支也适用于省略 `ctx.hostName` 的调用。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 清单读取或 JSON 解析失败 | 报清单路径和原始错误原因 | 读取并解析 manifest.json | 缺文件、路径为目录及坏 JSON 的错误原因可见 |
| 清单结构非法 | 拒绝而非猜测 | 检查 JSON 对象、skill 与所属 Skill 名匹配、sections 数组、id/file/title/trigger 四个非空字符串、重复 id/file、禁止 applies_when/required_for | 在单独的测试目录里放入格式错误的清单，确认构建报错 |
| 缺 id 或找不到 | 抛错 | genSection、findSection | 独立反例 |
| 引用的模板缺失或不可读 | 校验失败时停止构建 | SECTION 的两宿主分支均先核对目标；Claude 索引核对列出的模板；非 Claude 空索引不读取 | 保留 manifest 声明但移除模板；分别核对 Claude 指针、其他宿主内联和 Claude 索引 |
| Claude 分段 | 不内联正文 | runtimeRootVar/skills/skill/sections/file 指针 | 准确路径、STOP、必须先读完整分段，不能凭记忆执行 |
| 其他宿主分段 | 内联原模板 | 读取 .tmpl，trimEnd | 正文和无指针 |
| 索引 | Claude 展示，其他为空 | `skillArg` 选择清单；当前 Skill 用相对路径，其他 Skill 用目标的安装路径 | 核对当前 Skill 的相对路径、跨 Skill 的完整路径及非 Claude 空索引 |

## Dependencies

各 Skill 的 skills/<skill>/sections/manifest.json 和 .md.tmpl；主构建器负责递归解析。

## Tests

`test/sections-resolver.test.ts`：清单校验、Claude 指针、其他宿主内联和索引各分支。
