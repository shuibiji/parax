# gen-skill-docs

`scripts/gen-skill-docs.ts`

## Purpose

构建入口。读每个 Skill 的模板，把 `{{占位}}` 换成生成器写出的文字，按宿主写出最终的 Skill 文件。`bun run build` 和 `bun run skill:check` 都经过它（`package.json` 的 `build`、`skill:check`）。

- Claude（默认；`PARAX_HOST` 不设或设为 `claude`）：在仓库里写 `skills/<名字>/SKILL.md`、`skills/<名字>/sections/*.md`、`llms.txt`、`docs/TODOS-format.md`。
- Codex（`PARAX_HOST=codex`）：写到 `PARAX_GENERATED_ROOT`（不设就是仓库根）下的 `.agents/skills/parax-<名字>/SKILL.md` 和 `agents/openai.yaml`；跳过 codex 这个 Skill（`hosts/codex.ts:31`）；同样写 `llms.txt` 和 `docs/TODOS-format.md`。
- `--dry-run`：只比对、不写盘，有不一致就列出来并失败。
- `--model`：指定模型族，决定前言里追加哪一份模型补充规则；不指定时用宿主配置的默认值。

每个 Skill 用哪一级前言写死在 `SKILL_PREAMBLE_TIERS`（`:67`）：learn、upgrade 用一级；bdd、careful、checklists、context-restore、context-save、freeze、tdd、unfreeze 不用前言；其余 19 个用二级，其中 `plan-case-review` 和 `case-review` 按 [Preamble](resolvers/gen-preamble.md) 的同一等级名单登记。模板的 `preamble-tier` 按完整声明值检查，只接受规定的整数 1 或 2；不取数字前缀，不把 `2.5` 或 `2junk` 当成 2。不使用前言的 Skill 仍按固定表检查声明缺席和占位个数。

## Flow

```text
读参数：--dry-run、--model、PARAX_HOST
 │
生成 llms.txt 和 docs/TODOS-format.md 的内容
 │
找出 skills/ 下有 SKILL.md.tmpl 的目录
 │
核对完整的前言等级值、固定等级表和 {{PREAMBLE}} 个数 ──非法或不符──▶ 列出全部错误，退出 1
 │
宿主是 Claude？
 ├─ 是 ─▶ 认领退役文件：模板已删、生成标记在构建写入的位置 ──▶ 删除（--dry-run 只报告）
 │        每个 Skill：替换占位 ─▶ 改写 Skill 调用名 ─▶ 处理 frontmatter ─▶ 在 frontmatter 后加生成标记 ─▶ 写 SKILL.md
 │        每个分段模板：替换占位 ─▶ 改写 Skill 调用名 ─▶ 第一行加生成标记 ─▶ 写 sections/*.md
 │
 └─ 否 ─▶ 校验宿主配置 ──有错──▶ 列出错误，退出 1
          每个 Skill（跳过宿主排除的）：替换占位 ─▶ 宿主改写 ─▶ 加生成标记 ─▶ 写 SKILL.md（Codex 另写 agents/openai.yaml）
          按生成标记的位置确认归属：只删除我们生成的退役目录（--dry-run 按相同标准只报告）；手写、空目录、正文引用标记的目录都保留
 │
--dry-run：全部一致 ─▶ 打印汇总，退出 0；有不一致、缺文件或旧文件 ─▶ 列出，退出 1
```

替换占位（`renderTemplate`，`:134`）：

```text
匹配 {{名字}} 或 {{名字:参数}}（参数只能是字母、数字、下划线、短横线）
 ├─ 宿主屏蔽了这个名字 ─▶ 换成空
 ├─ 注册表里没有这个名字（只认注册表自己的名字，不认原型链上的）─▶ 报错
 └─ 有 ─▶ 调用对应生成器
反复替换直到没有变化，最多 6 轮
仍有 {{ ─▶ 报错
最后按宿主配置替换工具名
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 不设 `PARAX_HOST` 或设为 `claude` | 在仓库里生成 Claude 版 | `main()`（`:415`）的 Claude 分支 | `test/build-idempotency.test.ts`：两次构建字节相同，和仓库里的产物一致，生成标记在 frontmatter 之后 |
| `PARAX_HOST=codex` | 校验宿主配置后生成 Codex 版，跳过 codex Skill，另写 `agents/openai.yaml` | `buildExternalSkill`（`:356`） | `test/gen-skill-docs.test.ts`：在临时目录生成带前缀的 Skill 和元数据，没有 parax-codex |
| 未知宿主 | 报错退出 | `getHostConfig` | `test/host-machinery.test.ts`：拒绝未知宿主和原型链上的名字 |
| `--model` 没给值或值不认识 | 报错，退出 1，不写盘 | `MODEL_OVERRIDE`（`:37`） | `test/gen-skill-docs.test.ts`：缺值和未知模型都在构建前退出 |
| 前言等级不是完整的合法整数、和固定表不符、Skill 没登记、登记了却没有模板、`{{PREAMBLE}}` 个数不对 | 列出全部错误，退出 1 | `readTier`、`skillPreambleContractErrors`（`:104`） | `test/gen-skill-docs.test.ts`：拒绝 `2.5`、`2junk` 等非法完整值，并核对等级不符、占位个数和登记；`test/preamble.test.ts`：每个真实 Skill 符合固定表 |
| 占位被宿主屏蔽 | 换成空 | `renderTemplate` | `test/gen-skill-docs.test.ts`：宿主屏蔽的占位换成空 |
| 占位名不在注册表，包括原型链上的名字 | 报错 | 同上 | `test/gen-skill-docs.test.ts`：未知名字和 `constructor` 都报错 |
| 6 轮后仍有 `{{` | 报错 | 同上 | `test/gen-skill-docs.test.ts`：残留占位括号报错 |
| Claude：模板已删，旧 `SKILL.md` 的生成标记紧跟在 frontmatter 后面（没有 frontmatter 时在第一行） | 删除；`--dry-run` 只报告 | `reconcileClaudeOrphans`（`:290`）、`hasGeneratedHeader`（`:261`） | `test/host-machinery.test.ts`：只报告和删除生成的 Skill 与分段旧文件 |
| Claude：分段 `.md` 没有对应的 `.md.tmpl`，且第一行是生成标记 | 同上 | 同上 | 同上 |
| Claude：文件不是我们生成的（没有生成标记，或标记不在构建写入的位置） | 保留 | 同上 | 同上 |
| Codex：输出目录里有不再生成的目录，其中 `SKILL.md` 的生成标记位于 frontmatter 后或无 frontmatter 时的第一行，名字以 `parax-` 开头或是现有 Skill 名 | 删除整个目录；`--dry-run` 报告为 orphan；其他目录保留 | `main()`（`:520` 起） | `test/gen-skill-docs.test.ts`：只删除自己生成的旧目录 |
| Codex：手写目录、空目录或只在正文引用生成标记 | 构建不删除，只读检查不报 orphan | `hasGeneratedHeader` 和 Codex 清理循环 | `test/gen-skill-docs.test.ts`：两种模式保留手写内容和空目录，真实退役产物先只报、再删除、再检查通过 |
| `--dry-run` 且全部一致 | 打印汇总，退出 0 | `main()` | `test/skill-check-freshness.test.ts`：当前产物健康 |
| `--dry-run` 且有不一致、缺文件或旧文件 | 列出，退出 1，不写盘 | `main()` | `test/gen-skill-docs.test.ts`：缺失的产物被报告且不写盘；`test/skill-check-freshness.test.ts`：手改的文件判为过期 |

## Dependencies

`scripts/resolvers/index.ts` 的 RESOLVERS 和 BuildContext；`hosts/index.ts` 的宿主配置；`scripts/host-config.ts` 的配置校验；`scripts/host-docs.ts` 的宿主名称、frontmatter、路径和元数据改写；`scripts/models.ts` 的模型族；`scripts/gen-llms-txt.ts` 的索引内容；`genTodosFormat` 的固定待办格式。模板和分段来自 `skills/`，两宿主共用同一模板源。

## Tests

`test/gen-skill-docs.test.ts`（单独测试）；另见 `test/build-idempotency.test.ts`、`test/host-machinery.test.ts`、`test/preamble.test.ts`、`test/section-mechanism.test.ts`、`test/host-suppression.test.ts`、`test/skill-check-freshness.test.ts`。
