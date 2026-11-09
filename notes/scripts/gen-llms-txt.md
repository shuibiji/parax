# gen-llms-txt

`scripts/gen-llms-txt.ts`

## Purpose

生成仓库最上层目录的 `llms.txt`：一份给 AI 看的技能目录，列出每个技能的名字、文档路径和一句话说明，让 AI 不用把每个技能都读一遍就知道有哪些流程。`package.json` 的 `files` 包含 `llms.txt`，随 npm 包发布。

技能目录的发现规则（跳过以 `.` 开头的目录和 `node_modules`、`.git`、`dist`）和有主模板的技能名单（按名字排序）也由这个文件导出（`skillDirectories`、`templateDirectories`），构建入口和 skill-check 共用同一份。

构建入口每次构建都会生成它，而且用严格模式：哪个技能缺名字或说明，就报错停止（`scripts/gen-skill-docs.ts` 的 `generateLlmsTxt({root, strict: true})`）。普通构建等本次的技能文件都生成成功后，才把它写到这次构建的输出目录（构建 Claude 时是仓库最上层目录，构建 Codex 时是 Codex 的输出目录），生成技能文件时报错就不写；只读构建（`--dry-run`）不写，只和那里已有的文件比对，缺失或不一致算构建失败，规则见[构建入口](gen-skill-docs.md)。两种宿主生成的内容完全一样，文档链接都按仓库里的目录写。

从模板开头信息区（frontmatter）提取 name 和 description，解析规则见[宿主文档改写](host-docs.md)。使用解析后的实际说明判断字段是否齐全；空说明块按缺 description 处理。

内容固定为：

```text
# parax
> 一句话介绍
Conventions:
- 调用技能：Claude Code 用 /parax:<名字>，Codex 用 $parax-<名字>（Codex 没有 codex 技能）
- 技能文档在 skills/<名字>/SKILL.md
- 用技能前先读项目说明：Claude Code 读 CLAUDE.md，Codex 读 AGENTS.md
## Skills
- [<名字>](skills/<名字>/SKILL.md): <说明的第一句>   ← 每个技能一行，按名字排序
## More
（PARAX.md 链接、npm 包名、本文件由 bun run build 生成）
```

## Flow

```text
找出 skills/ 下有 SKILL.md.tmpl 的目录（跳过以 . 开头的目录和 node_modules、.git、dist），按名字排序
 │
逐个按宿主文档改写规则提取模板 frontmatter 的 name 和 description 实际内容
 ├─ 缺 name 或 description（含空说明块）
 │    ├─ 严格模式 ─▶ 报错停止
 │    └─ 非严格模式 ─▶ 记一条警告，跳过这个技能
 └─ 齐全 ─▶ 收进列表
 │
写固定开头（含两种宿主的调用写法和项目说明文件）
 │
按名字排序，每个技能写一行：说明只取第一句，空白合并成一个空格
 │
写固定结尾，返回内容、技能列表和警告

构建入口调用（严格模式）
 ├─ 普通构建 ─▶ 本次技能文件都生成成功后，写到这次构建的输出目录；生成技能文件时报错就不写
 └─ 只读构建 ─▶ 和输出目录里已有的 llms.txt 比对，缺失或不一致算构建失败

单独运行命令行
 ├─ --dry-run ─▶ 只生成不写：和仓库里的 llms.txt 相同 ─▶ 打印 up to date，退出 0；不同或缺失 ─▶ 打印 OUT OF DATE，退出 1
 └─ 否则 ─▶ 先写好完整内容，再替换仓库里的 llms.txt
 生成或写入完成后，先把警告打印到标准错误，再打印检查结果或写入结果；--strict 打开严格模式
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正常生成 | 固定开头、每个技能一行、固定结尾 | `generateLlmsTxt`（`:73`） | `test/llms-txt-shape.test.ts`：输出结构和必需章节、每个模板恰好出现一次、说明在一行内 |
| 读取模板说明 | 按[宿主文档改写](host-docs.md)规则提取实际内容，再判断是否缺字段 | `generateLlmsTxt` 调用 `extractNameAndDescription` | `test/llms-txt-shape.test.ts`：单行和多行说明生成正确索引 |
| 调用约定 | 同时写明两种宿主的调用写法和项目说明文件 | 同上 | 约定里同时有 `/parax:<名字>`、`$parax-<名字>`、`CLAUDE.md`、`AGENTS.md` |
| 严格模式下缺 name 或 description（含空说明块） | 报错停止 | 同上 | `test/llms-txt-shape.test.ts`：严格模式拒绝缺说明或空说明块的技能 |
| 非严格模式下缺 name 或 description（含空说明块） | 记警告，跳过，其他技能照常 | 同上 | `test/llms-txt-shape.test.ts`：非严格模式警告并跳过缺说明或空说明块的技能 |
| 构建入口普通构建 | 本次技能文件都生成成功后，写到这次构建的输出目录；生成技能文件时报错就不写 | `scripts/gen-skill-docs.ts`，见[构建入口](gen-skill-docs.md) | Codex 临时构建在输出目录写出与仓库相同的 `llms.txt`；模板含未知占位时构建失败，`llms.txt` 保持原样 |
| 构建入口只读构建 | 缺失或不一致算构建失败 | 同上，见[构建入口](gen-skill-docs.md) | 文件过期时只读构建失败且不写盘 |
| 命令行写入 | 先写好完整内容，再替换仓库里的 `llms.txt`；写入内容和生成内容完全一致 | `writeLlmsTxt`（`:128`） | `test/llms-txt-shape.test.ts`：先写完整内容再替换，内容完全一致 |
| 命令行 `--dry-run` 且内容一致 | 打印 up to date，退出 0 | 文件末尾的命令行入口（`:136`） | `test/llms-txt-shape.test.ts`：命令行只检查时报告为最新 |
| 命令行 `--dry-run` 且内容不同或文件缺失 | 打印 OUT OF DATE，退出 1 | 同上 | `test/llms-txt-shape.test.ts`：在隔离目录里运行命令行，文件缺失和内容过期都报错，且不写文件 |
| 仓库里的 `llms.txt` | 和当前模板生成的内容一致 | `bun run build` | `test/llms-txt-shape.test.ts`：已提交的文件和模板一致 |
| npm 包 | 包含 `llms.txt` | `package.json` 的 `files` | `test/llms-txt-shape.test.ts`：npm 包包含 llms.txt |

## Dependencies

`scripts/host-docs.ts` 的 `extractNameAndDescription`；`lib/file-transaction.ts` 的 `writeFileAtomic`。

## Tests

`test/llms-txt-shape.test.ts`。
