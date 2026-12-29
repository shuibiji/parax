# gen-llms-txt

`scripts/gen-llms-txt.ts`

## Purpose

生成仓库最上层目录的 `llms.txt`：一份给 AI 看的技能目录，列出每个技能的名字、文档路径和单行摘要，让 AI 不用把每个技能都读一遍就知道有哪些流程。`package.json` 的 `files` 包含 `llms.txt`，随[发布归档](../install-doc.md#release-assets)交付。

模板目录名不支持空格。技能目录的发现规则（跳过以 `.` 开头的隐藏目录（含 `.git`）和 `node_modules`、`dist`）和有主模板的技能名单（按名字排序）也由这个文件导出（`skillDirectories`、`templateDirectories`），构建入口和 skill-check 共用同一份。

构建入口先用 `generateLlmsTxt({root, strict: true})` 严格检查模板并生成索引。三家宿主生成的内容一致，文档链接都指向仓库里的技能目录。写入时机与 `--dry-run` 比对规则见[构建入口](gen-skill-docs.md#branches)。

从模板开头的 frontmatter 提取 `name` 和 `description`，解析规则见[宿主文档改写](host-docs.md#flow)。索引用 `name` 显示和排序，用模板所在的目录生成链接。返回的 `skills` 条目只含名称和完整说明。写索引正文时，从说明开头取到第一个后接空白的英文句号、感叹号或问号，保留该标点；没有这样的标点就取完整说明。再将连续空白合成一个空格，去掉首尾空白，得到单行摘要。

内容固定为：

```text
# parax
> 简短介绍
Conventions:
- 调用技能：Claude Code 用 /parax:<名字>，Codex 用 $parax-<名字>，AGY 用 /parax-<名字>
- 技能文档在 skills/<模板目录>/SKILL.md
- 用技能前先读项目说明：Claude Code 读 CLAUDE.md，Codex 和 AGY 读 AGENTS.md
## Skills
- [<显示名>](skills/<模板目录>/SKILL.md): <单行摘要>   ← 每个技能一行，按显示名排序
## More
（PARAX.md 链接、发布归档说明、本文件由 bun run build 生成）
```

## Flow

```text
找出 skills/ 下有 SKILL.md.tmpl 的目录（跳过以 . 开头的隐藏目录和 node_modules、dist），按名字排序
 │
逐个读取模板并解析 frontmatter 的 name 和 description
 ├─ 这份模板读取或解析失败 ─▶ 严格模式带模板路径和原因报错停止；非严格模式记下路径和原因，跳过这一份
 ├─ 缺 name 或 description（含空说明块）
 │    ├─ 严格模式 ─▶ 报错停止
 │    └─ 非严格模式 ─▶ 记一条警告，跳过这个技能
 └─ 齐全 ─▶ 保留名称、说明和模板目录
 │
按显示名排序
 │
写固定开头（含三家宿主的调用写法和项目说明文件），再为每个技能写一行，附上说明的单行摘要
 │
写固定结尾，返回内容、技能列表和警告

单独运行命令行（--strict 打开严格模式）
 生成索引，先把收集到的模板警告逐条打印到标准错误
 ├─ --dry-run ─▶ 只检查，不写文件
 │    ├─ 内容相同 ─▶ 打印 up to date，退出 0
 │    └─ 内容不同或文件缺失 ─▶ 打印 OUT OF DATE，退出 1
 └─ 否则 ─▶ 替换仓库里的 llms.txt，成功后打印写入结果；写入失败则报错退出
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正常生成 | 固定开头、每个技能一行、固定结尾 | `generateLlmsTxt` | `test/llms-txt-shape.test.ts`：输出结构和必需章节、每个模板恰好出现一次、说明在一行内 |
| 读取模板说明 | 按[宿主文档改写](host-docs.md)规则提取实际内容，再判断是否缺字段 | `generateLlmsTxt` 调用 `extractNameAndDescription` | `test/llms-txt-shape.test.ts`：单行和多行说明生成正确索引 |
| 模板名称与目录不同 | 标签和排序用 frontmatter 的 `name`，链接用模板目录 | `generateLlmsTxt` | 两个条目按显示名排序，各自链接到实际目录；返回的 `skills` 条目只含 `name`、`description` |
| 单个模板读取或解析失败 | 严格模式带路径和原因报错停止；非严格模式将路径和原因写入 `warnings`，继续收录其余模板 | 同上 | `test/llms-txt-shape.test.ts`：引号未闭合时，严格模式报出模板路径和原因，非严格模式记下警告并保留有效条目 |
| 调用约定 | 同时写明三家宿主的调用写法和项目说明文件 | 同上 | 约定里同时有 `/parax:<名字>`、`$parax-<名字>`、`/parax-<名字>`、`CLAUDE.md`、`AGENTS.md` |
| 严格模式下缺 name 或 description（含空说明块） | 报错停止 | 同上 | `test/llms-txt-shape.test.ts`：严格模式拒绝缺说明或空说明块的技能 |
| 非严格模式下缺 name 或 description（含空说明块） | 记警告，跳过，其他技能照常 | 同上 | `test/llms-txt-shape.test.ts`：非严格模式警告并跳过缺说明或空说明块的技能 |
| 命令行写入 | 先打印已有的模板警告，再用生成的完整内容替换仓库里的 `llms.txt`；写入失败时报实际错误 | 命令行入口调用 `writeFileAtomic` | `test/llms-txt-shape.test.ts`：替换后读回生成内容；写入失败时仍能看到之前的模板警告 |
| 命令行 `--dry-run` 且内容一致 | 打印 up to date，退出 0 | 命令行入口的 `--dry-run` 分支 | `test/llms-txt-shape.test.ts`：命令行只检查时报告为最新 |
| 命令行 `--dry-run` 且内容不同或文件缺失 | 打印 OUT OF DATE，退出 1 | 同上 | `test/llms-txt-shape.test.ts`：在隔离目录里运行命令行，文件缺失和内容过期都报错，且不写文件 |
| 仓库里的 `llms.txt` | 和当前模板生成的内容一致 | `bun run build` | `test/llms-txt-shape.test.ts`：已提交的文件和模板一致 |
| 发布归档 | 包含 `llms.txt` | `package.json` 的 `files` | `test/llms-txt-shape.test.ts`：读取 `package.json`，确认 `files` 列有 `llms.txt` |

## Dependencies

`scripts/host-docs.ts` 的 `extractNameAndDescription`；`lib/file-write.ts` 的 `writeFileAtomic`；`lib/platform/host-install.ts` 的 `DEFAULT_RELEASE_BASE_URL`。

## Tests

`test/llms-txt-shape.test.ts`。
