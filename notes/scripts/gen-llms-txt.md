# gen-llms-txt

`scripts/gen-llms-txt.ts`

## Purpose

生成仓库最上层目录的 `llms.txt`：一份给 AI 看的技能目录，列出每个技能的名字、文档路径和单行摘要，让 AI 不用把每个技能都读一遍就知道有哪些流程。`package.json` 的 `files` 包含 `llms.txt`，随 npm 包发布。

模板目录名不支持空格。技能目录的发现规则（跳过以 `.` 开头的目录和 `node_modules`、`.git`、`dist`）和有主模板的技能名单（按名字排序）也由这个文件导出（`skillDirectories`、`templateDirectories`），构建入口和 skill-check 共用同一份。

构建入口每次都先用严格模式生成索引（`generateLlmsTxt({root, strict: true})`）。模板缺名字或说明、读取或解析失败时，报错停止。普通构建等本次的技能文件都生成成功后，才把它写到这次构建的输出目录（构建 Claude 时是仓库最上层目录，构建 Codex 时是 Codex 的输出目录），生成技能文件时报错就不写；只读构建（`--dry-run`）不写，只和那里已有的文件比对，缺失或不一致算构建失败，规则见[构建入口](gen-skill-docs.md)。两种宿主生成的内容完全一样，文档链接都按仓库里的目录写。

从模板开头的 frontmatter 提取 `name` 和 `description`，解析规则见[宿主文档改写](host-docs.md#flow)。索引用 `name` 显示和排序，用模板所在的目录生成链接。返回的 `skills` 条目只含名称和完整说明。写索引正文时，从说明开头取到第一个后接空白的英文句号、感叹号或问号，保留该标点；没有这样的标点就取完整说明。再将连续空白合成一个空格，去掉首尾空白，得到单行摘要。

内容固定为：

```text
# parax
> 简短介绍
Conventions:
- 调用技能：Claude Code 用 /parax:<名字>，Codex 用 $parax-<名字>（Codex 没有 codex 技能）
- 技能文档在 skills/<模板目录>/SKILL.md
- 用技能前先读项目说明：Claude Code 读 CLAUDE.md，Codex 读 AGENTS.md
## Skills
- [<显示名>](skills/<模板目录>/SKILL.md): <单行摘要>   ← 每个技能一行，按显示名排序
## More
（PARAX.md 链接、npm 包名、本文件由 bun run build 生成）
```

## Flow

```text
找出 skills/ 下有 SKILL.md.tmpl 的目录（跳过以 . 开头的目录和 node_modules、.git、dist），按名字排序
 ├─ 列出 skills/ 目录失败 ─▶ 严格和非严格模式都抛出原始错误，停止生成
 │
逐个读取模板并解析 frontmatter 的 name 和 description
 ├─ 这份模板读取或解析失败 ─▶ 严格模式带模板路径和原因报错停止；普通模式记下路径和原因，跳过这一份
 ├─ 缺 name 或 description（含空说明块）
 │    ├─ 严格模式 ─▶ 报错停止
 │    └─ 非严格模式 ─▶ 记一条警告，跳过这个技能
 └─ 齐全 ─▶ 保留名称、说明和模板目录
 │
写固定开头（含两种宿主的调用写法和项目说明文件）
 │
按显示名排序，每个技能写一行，附上说明的单行摘要
 │
写固定结尾，返回内容、技能列表和警告

构建入口调用（严格模式）
 ├─ 普通构建 ─▶ 本次技能文件都生成成功后，写到这次构建的输出目录；生成技能文件时报错就不写
 └─ 只读构建 ─▶ 和输出目录里已有的 llms.txt 比对，缺失或不一致算构建失败

单独运行命令行（--strict 打开严格模式）
 生成索引，先把收集到的模板警告逐条打印到标准错误
 ├─ --dry-run ─▶ 只检查，不写文件
 │    ├─ 读取已有 llms.txt 时报错 ─▶ 报告原始读取错误，非零退出
 │    ├─ 内容相同 ─▶ 打印 up to date，退出 0
 │    └─ 内容不同或文件缺失 ─▶ 打印 OUT OF DATE，退出 1
 └─ 否则 ─▶ 替换仓库里的 llms.txt，成功后打印写入结果；写入失败则报错退出
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 列出 `skills/` 目录失败 | 两种模式都抛出原始错误，停止生成 | `templateDirectories` 调用 `skillDirectories` 列目录 | 指定根目录下没有 `skills/` 时，两种模式均抛出 `ENOENT`，不返回索引 |
| 正常生成 | 固定开头、每个技能一行、固定结尾 | `generateLlmsTxt`（`:73`） | `test/llms-txt-shape.test.ts`：输出结构和必需章节、每个模板恰好出现一次、说明在一行内 |
| 读取模板说明 | 按[宿主文档改写](host-docs.md)规则提取实际内容，再判断是否缺字段 | `generateLlmsTxt` 调用 `extractNameAndDescription` | `test/llms-txt-shape.test.ts`：单行和多行说明生成正确索引 |
| 模板名称与目录不同 | 标签和排序用 frontmatter 的 `name`，链接用模板目录 | `generateLlmsTxt` | 两个条目按显示名排序，各自链接到实际目录；返回的 `skills` 条目只含 `name`、`description` |
| 单个模板读取或解析失败 | 严格模式带路径和原因报错停止；普通模式将路径和原因写入 `warnings`，继续收录其余模板 | 同上 | `test/llms-txt-shape.test.ts`：读取失败和引号未闭合时，严格模式报错，普通模式保留有效条目 |
| 调用约定 | 同时写明两种宿主的调用写法和项目说明文件 | 同上 | 约定里同时有 `/parax:<名字>`、`$parax-<名字>`、`CLAUDE.md`、`AGENTS.md` |
| 严格模式下缺 name 或 description（含空说明块） | 报错停止 | 同上 | `test/llms-txt-shape.test.ts`：严格模式拒绝缺说明或空说明块的技能 |
| 非严格模式下缺 name 或 description（含空说明块） | 记警告，跳过，其他技能照常 | 同上 | `test/llms-txt-shape.test.ts`：非严格模式警告并跳过缺说明或空说明块的技能 |
| 构建入口普通构建 | 本次技能文件都生成成功后，写到这次构建的输出目录；生成技能文件时报错就不写 | `scripts/gen-skill-docs.ts`，见[构建入口](gen-skill-docs.md) | Codex 临时构建在输出目录写出与仓库相同的 `llms.txt`；模板含未知占位时构建失败，`llms.txt` 保持原样 |
| 构建入口只读构建 | 缺失或不一致算构建失败 | 同上，见[构建入口](gen-skill-docs.md) | 文件过期时只读构建失败且不写盘 |
| 命令行写入 | 先打印已有的模板警告，再用生成的完整内容替换仓库里的 `llms.txt`；写入失败时报实际错误 | 命令行入口调用 `writeFileAtomic` | `test/llms-txt-shape.test.ts`：替换后读回生成内容；写入失败时仍能看到之前的模板警告 |
| 命令行 `--dry-run` 且内容一致 | 打印 up to date，退出 0 | 命令行入口的 `--dry-run` 分支 | `test/llms-txt-shape.test.ts`：命令行只检查时报告为最新 |
| 命令行 `--dry-run` 且内容不同或文件缺失 | 打印 OUT OF DATE，退出 1 | 同上 | `test/llms-txt-shape.test.ts`：在隔离目录里运行命令行，文件缺失和内容过期都报错，且不写文件 |
| 命令行 `--dry-run` 读取已有索引失败 | 报告原始读取错误，非零退出，不写文件 | 命令行入口在比较内容前调用 `readFileSync` | 文件存在但当前账号无读取权限时，报告读取错误，不打印 `OUT OF DATE` |
| 仓库里的 `llms.txt` | 和当前模板生成的内容一致 | `bun run build` | `test/llms-txt-shape.test.ts`：已提交的文件和模板一致 |
| npm 包 | 包含 `llms.txt` | `package.json` 的 `files` | `test/llms-txt-shape.test.ts`：读取 `package.json`，确认 `files` 列有 `llms.txt` |

## Dependencies

`scripts/host-docs.ts` 的 `extractNameAndDescription`；`lib/file-transaction.ts` 的 `writeFileAtomic`。

## Tests

`test/llms-txt-shape.test.ts`。
