# gen-sections

## Purpose

`scripts/resolvers/gen-sections.ts` 在构建时解析 `{{SECTION:id}}` 和 `{{SECTION_INDEX:skill}}`。Claude 主文件保留分段指针和索引，运行到对应步骤时再读分段。Codex 和 AGY 直接使用内联正文。两个入口省略 `ctx.hostName` 时都按 Claude 处理。

分段清单位于 `skills/<skill>/sections/manifest.json`。`skill` 是所属 Skill 名称，`sections` 按索引显示顺序列出分段。每项有四个非空字符串：`id` 用于查找，`file` 是分段文件名，`title` 是标题，`trigger` 描述何时读这一段。指针的 `Before` 和索引的 `When` 都沿用 `trigger` 原文。

## Flow

```text
SECTION
 ├─ 缺 id → 抛错
 └─ 有 id → 读取并解析当前 Skill 清单，按 id 查找
            ├─ 未登记 → 抛错
            ├─ Claude → 返回指向安装路径的 STOP/Read 指针
            └─ 其他宿主 → 读取 <file>.tmpl，去掉末尾空白，交主构建器继续解析
SECTION_INDEX
 ├─ 非 Claude → 直接返回空字符串
 └─ Claude → 读取并解析指定 Skill 的清单，省略参数时读当前 Skill
             → 按清单顺序生成索引，每行使用 sections/<file>

读取清单、解析 JSON 或读取内联模板失败 → 原始错误传给主构建器
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| `SECTION` 缺 id 或 id 未登记 | 停止构建并指出缺少的参数或登记项 | `genSection` 先检查参数，`findSection` 再查清单 | 分别传入空缺参数和未登记 id，核对错误内容 |
| Claude 分段 | 返回指针，要求执行该步前完整读取分段 | 用 `trigger` 和 `<runtimeRootVar>/skills/<skill>/sections/<file>` 生成读取指令 | 对照清单核对指针的条件和完整路径 |
| 其他宿主分段 | 返回内联正文 | 读取 `<file>.tmpl` 并执行 `trimEnd()`，嵌套占位符交主构建器展开 | 与原模板正文比对，并检查嵌套占位符的渲染结果 |
| Claude 索引 | 列出触发条件和分段相对路径 | 按 `skillArg ?? ctx.skillName` 选清单，逐项输出 `sections/<file>` | 核对表头、清单各行、显式指定的 Skill 和默认宿主 |
| 其他宿主索引 | 返回空字符串 | 在读取清单前返回 | 用没有分段清单的 Skill 调用，核对空结果 |
| 文件读取或 JSON 解析失败 | 结束本次渲染 | 沿用 `readFileSync` 或 `JSON.parse` 的原始错误 | 缺清单时核对 `ENOENT` 与清单路径 |

## Dependencies

清单和分段模板由所属 Skill 提供。`scripts/resolvers/index.ts` 登记两个入口；`scripts/gen-skill-docs.ts` 继续解析内联正文中的占位符，并为 Claude 单独生成分段文件。

## Tests

- `test/sections-resolver.test.ts` 核对指针、模板正文、索引、默认宿主和缺失引用。`test/section-mechanism.test.ts` 验证 Claude 和 Codex 的完整渲染。`test/gen-resolvers-index.test.ts` 核对 Codex 和 AGY 均省略分段索引。
- `test/section-manifest-consistency.test.ts` 检查仓库中的清单结构、字段、id 和文件名的唯一性，以及清单、模板和分段产物是否齐全。
- `test/carve-inline.test.ts` 检查内联对照的正文、标题和分段引用；`test/carve-ab-fixture.test.ts` 核对评审计划与预期发现。
- `test/touchfiles.test.ts` 检查生成器变动时选中的付费套件；`test/resolver-coverage.test.ts` 核对生成器的测试登记。
- `test/skill-e2e-ship-section-loading.test.ts` 在付费运行时核对 Ship 读段和执行测试的顺序；`test/skill-e2e-carve-ab.test.ts` 校准评审判分，对比分段版和内联版的实际读取、报告发布和缺陷覆盖。
