# gen-llms-txt

`scripts/gen-llms-txt.ts`

## Purpose

生成仓库根目录的 `llms.txt`：列出每个 Skill 的名字、文档路径和一句话说明，让代理不用读全部 Skill 就知道有哪些流程。构建入口每次构建都用严格模式生成它（`scripts/gen-skill-docs.ts` 的 `generateLlmsTxt({root, strict: true})`），Claude 版写进仓库，Codex 版写进 Codex 的输出根目录。`package.json` 的 `files` 包含 `llms.txt`，随 npm 包发布。

内容固定为：

```text
# parax
> 一句话介绍
Conventions:（三条固定说明）
## Skills
- [/<名字>](skills/<名字>/SKILL.md): <说明的第一句>   ← 每个 Skill 一行，按名字排序
## More
（PARAX.md 链接、npm 包名、本文件由 bun run build 生成）
```

## Flow

```text
找出 skills/ 下有 SKILL.md.tmpl 的目录（跳过以 . 开头的目录和 node_modules、.git、dist），按名字排序
 │
逐个读模板 frontmatter 的 name 和 description
 ├─ 缺 name 或 description
 │    ├─ 严格模式 ─▶ 报错停止
 │    └─ 非严格模式 ─▶ 记一条警告，跳过这个 Skill
 └─ 齐全 ─▶ 收进列表
 │
按名字排序，每个 Skill 写一行：说明只取第一句，空白合并成一个空格
 │
返回内容、Skill 列表和警告

命令行
 ├─ --dry-run ─▶ 只生成不写：和仓库里的 llms.txt 相同 ─▶ 打印 up to date；不同 ─▶ 打印 OUT OF DATE，退出 1
 └─ 否则 ─▶ 原子写入仓库的 llms.txt
 两种情况都先把警告打印到标准错误；--strict 打开严格模式
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正常生成 | 固定开头、每个 Skill 一行、固定结尾 | `generateLlmsTxt`（`:73`） | `test/llms-txt-shape.test.ts`：内容形状、每个模板恰好出现一次、说明在一行内 |
| 严格模式下缺 name 或 description | 报错停止 | 同上 | `test/llms-txt-shape.test.ts`：严格模式拒绝缺说明的 Skill |
| 非严格模式下缺 name 或 description | 记警告，跳过，其他 Skill 照常 | 同上 | `test/llms-txt-shape.test.ts`：非严格模式警告并跳过 |
| 写入 | 原子替换，内容逐字节一致 | `writeLlmsTxt`（`:128`） | `test/llms-txt-shape.test.ts`：原子替换、字节一致 |
| 命令行 `--dry-run` 且内容一致 | 打印 up to date，退出 0 | 文件末尾的命令行入口（`:136`） | `test/llms-txt-shape.test.ts`：命令行只检查时报告为最新 |
| 命令行 `--dry-run` 且内容不同 | 打印 OUT OF DATE，退出 1 | 同上 | `test/llms-txt-shape.test.ts`：临时命令副本分别拒绝缺失和过期文件，且不写盘 |
| 仓库里的 `llms.txt` | 和当前模板生成的内容一致 | `bun run build` | `test/llms-txt-shape.test.ts`：已提交的文件和模板一致 |
| npm 包 | 包含 `llms.txt` | `package.json` 的 `files` | `test/llms-txt-shape.test.ts`：npm 包包含 llms.txt |

## Dependencies

`scripts/host-docs.ts` 的 `extractNameAndDescription`；`lib/file-transaction.ts` 的 `writeFileAtomic`。

## Tests

`test/llms-txt-shape.test.ts`。
