# gen-skill-docs

`scripts/gen-skill-docs.ts`

## Purpose

构建入口。按[技能目录发现规则](gen-llms-txt.md#purpose)读取 `skills/` 下各 Skill 的主模板，把 `{{占位}}` 换成生成器写出的文字，按宿主写出最终的 Skill 文件。`bun run build` 和 `bun run skill:check` 都经过它（`package.json` 的 `build`、`skill:check`）。

- 直接运行 `scripts/gen-skill-docs.ts` 时才读取命令行参数并构建。`--model` 和 `--catalog-mode` 按完整名称和值解析，支持 `--选项 值` 和 `--选项=值` 两种写法。遇到未知选项时，写盘前报出选项名并以 1 退出。导入模块提供 `SKILL_PREAMBLE_TIERS`、`renderTemplate`、`hasGeneratedHeader`、`agyHooks` 和 `buildExternalSkill`，不解析调用方的参数，也不读写产物。
- 主模板和 Claude 独立分段在读入时把 CRLF 换成 LF。Codex 和 AGY 内联分段保留读入时的换行，输出主文件时统一成 LF。
- Claude（默认；`PARAX_HOST` 不设或设为 `claude`）：默认在仓库里写 `skills/<名字>/SKILL.md`、`skills/<名字>/sections/*.md`、`llms.txt`、`docs/TODOS-format.md`。指定 `PARAX_GENERATED_ROOT` 时，上述文件全部写到该目录，仍从仓库读模板。先处理全部主文件，再处理这些 Skill 的分段。分段沿用所属主文件的 Skill 名、前言等级、宿主和模型。
- Codex（`PARAX_HOST=codex`）：写到 `PARAX_GENERATED_ROOT` 指定目录下的 `.agents/skills/parax-<名字>/SKILL.md` 和 `agents/openai.yaml`；没指定就报错退出，不往仓库里写。安装和检查时由调用方新建临时目录作为这个输出目录，产物不提交，安装流程从临时目录取走生成的技能，检查规则见 [skill-check](skill-check.md#flow)。解析 `SECTION` 时把所引用的分段内联进 `SKILL.md`（[gen-sections](resolvers/gen-sections.md#flow)）；同样写 `llms.txt` 和 `docs/TODOS-format.md`。某个 Skill 的输出位置经符号链接（文件系统里指向另一个位置的链接）指回 Claude 版产物时，跳过它的主文件和元数据，免得覆盖 Claude 版。
- 三家宿主都在构建开始时生成 `llms.txt` 和 `docs/TODOS-format.md` 的内容，等本次的技能文件都写完后才写入这两个文件；生成技能文件时报错，构建停止，这两个文件不写。
- 三家都构建全部 29 个主模板，含 `codex`。AGY（`PARAX_HOST=agy`）在 `PARAX_GENERATED_ROOT` 下生成 `.gemini/config/plugins/parax/`，沿用外部宿主的分段内联、回指跳过和公共文件规则。
- AGY 在展开、宿主改写、生成头和 LF 规范化后，把运行时与跨 Skill 路径分别换成调用方传入的 `PARAX_AGY_INSTALL_RUNTIME_ROOT` 和 `PARAX_AGY_INSTALL_SKILLS_ROOT` 绝对路径，再计算 UTF-8 字节。离线时保留未提供路径的宿主表达式，两项字节上限各预留 1,024 字节。入口正文从 frontmatter 闭合行后开始计算，含生成头，最多 24,000 字节；Skill 入口文件和每份引用块均最多 46,080 字节、800 行。超限时保留入口头部，按顺序列出必须先完整读取的 `references/part-NN.md`，正文依次写入这些文件。列表和引用可交错嵌套，代码围栏按引用层级闭合。缩进代码、表格、命令替换和续行命令段、heredoc 整体移动。表格按容器内的分隔行识别，尾管道不占用下一行。块外空行单独计量，按原样保留。单个不可拆块或索引自身超过上限时构建报错。
- 插件根 `plugin.json` 使用包版本；`rules/AGENTS.md` 取 `routingBlockForHost("agy")`。`hooks.json` 按 `parax-careful`、`parax-freeze`、`parax-question-fallback`、`parax-recovery` 分组，命令指向运行时 `hooks/agy/` 包装器，超时值 10。`PreToolUse` 分别匹配 `run_command`、`write_file|edit_file`，`PostToolUse` 匹配 `ask_question`，均用含 matcher 和 hooks 的数组。`Stop`、`SessionStart` 使用扁平命令数组。
- 宿主改写（Skill 名、调用写法、frontmatter、路径、元数据和安全 Skill 说明）按 [host-docs](host-docs.md#flow) 执行。Claude 主文件和分段在替换占位后改写 Skill 调用名；外部宿主先替换路径，再改写 Skill 调用名。
- `--dry-run`：只比对、不写盘，有不一致就列出来并失败。重建时沿用本次宿主和构建选项，去掉 `--dry-run`；主文件的生成标记后会提示沿用原宿主和构建选项，Codex 和 AGY 还会提示沿用同一 `PARAX_GENERATED_ROOT`。只有标为 orphan 的退役项由维护者手动删除。
- `--model`：指定模型类别，决定前言里追加哪一份模型补充规则；不指定时用宿主配置的默认值。
- `--catalog-mode`：`trim`（默认）或 `full`，只作用于 Claude 产物的简介，只在构建命令上使用。`trim`：按 YAML 字段 `description` 的字符串内容计算长度和断句。简介不少于 120 个字符、且裁短后缩短超过 20 个字符时，frontmatter 只留第一句（从简介开头找第一个后面跟着空白、或正好在全文末尾的句号、问号或感叹号，取到这里为第一句；找不到就取前 20 个词；第一句超过 200 个字符时截短并加 `...`），只有完整首句之后的文字才放进生成标记后的 `## When to invoke this skill` 一节。简介只有一个长句时，这一节只留标题，首句截掉的部分不移入正文。裁短后的说明写回 `description` 时必须是合法的 YAML 字符串：不加引号会被 YAML 读错的（比如含“冒号加空白”或以冒号结尾、含“空白加 #”或 `...`、以 YAML 标记字符开头），加引号并转义；其他原样写。`full`：保留完整简介，用于排查 Skill 选错。
- 退役产物：生成标记位于规定位置、但本次不再生成的旧文件或目录。Claude 是本次不生成的 Skill（主模板已删）留下的旧 `SKILL.md` 和分段，以及分段模板已删后留下的旧分段文件；外部宿主是本次不生成的 Skill 留下的目录。具体识别条件见分支表，主文件用 LF 或 CRLF 换行时按同一位置识别生成标记。退役产物由维护者删除；`--dry-run` 把它们列为 orphan 并失败。手写文件和目录不算退役产物。
- 普通构建处理完本次的技能文件后、写 `llms.txt` 和 `docs/TODOS-format.md` 之前，按行数从多到少列出各宿主的 `SKILL.md`、Claude 分段和 AGY 引用块 `references/part-NN.md` 的行数和估算 token（字符数除以 4），再给总计。每个 SKILL.md 生成后检查大小，超过 160000 字节就打印提醒，跳过写入的也检查；普通构建和 `--dry-run` 都打印，不影响结果。

`SKILL_PREAMBLE_TIERS` 固定各主模板的前言等级。29 个主模板中，bdd、careful、checklists、config、freeze、tdd、unfreeze、upgrade 共 8 个不用前言；`browse` 用一级，其余 20 个用二级，包括 `plan-case-review`。前言内容见 [Preamble](resolvers/gen-preamble.md#purpose)。固定表登记的每个 Skill 都必须有对应的生产主模板。用前言的主模板在开头的 frontmatter 声明 `preamble-tier`，完整值只接受 1 或 2，须与固定表一致；`{{PREAMBLE}}` 恰好出现一次。不用前言的主模板省略该字段和占位。正文示例里的 `preamble-tier` 不算声明。Claude 独立分段里的 `{{PREAMBLE}}` 最多出现一次，超过就报错。

## Flow

```text
直接运行脚本？ ──否（被导入）──▶ 提供固定等级表和公开函数，不构建
 │
读参数：--dry-run、--model、--catalog-mode ──未知选项、缺值或值不认识──▶ 报错，退出 1
 │
按 PARAX_HOST 取宿主配置 ──未知宿主──▶ 报错退出
 │
外部宿主先校验配置 ──有错──▶ 列出错误，退出 1
 │
外部宿主检查 PARAX_GENERATED_ROOT ──未指定──▶ 报错，退出 1，不读模板、不写盘
 │
生成 llms.txt 和 docs/TODOS-format.md 的内容
 │
按技能目录发现规则找出 skills/ 下有 SKILL.md.tmpl 的目录
 │
读主模板，CRLF 换行统一成 LF
 │
核对完整的前言等级值、固定等级表（含固定表登记项是否有生产模板）和 {{PREAMBLE}} 个数 ──非法或不符──▶ 列出全部错误，退出 1
 │
三家均使用完整主模板集合，包括 codex
 │
宿主是 Claude？
 ├─ 是 ─▶ 选择显式输出根或仓库根；--dry-run 先收集退役产物：本次不生成的旧主文件或分段，以及已删模板的旧分段；只认各自写入位置的生成标记
 │        每个要生成的 Skill：替换占位 ─▶ 改写 Skill 调用名 ─▶ 处理 frontmatter ─▶ 在 frontmatter 后加生成标记 ─▶ 按 --catalog-mode 处理简介 ─▶ 写 SKILL.md ─▶ 超过 160000 字节就打印提醒
 │        全部主文件处理完后，再按排序处理这些 Skill 的每个分段模板：CRLF 换行统一成 LF ─▶ {{PREAMBLE}} 超过一次 ─▶ 报错；否则按所属 Skill 的上下文替换占位 ─▶ 改写 Skill 调用名 ─▶ 第一行加生成标记 ─▶ 写 sections/*.md
 │        普通构建：打印每个 SKILL.md 和分段文件的行数、估算 token 和总计
 │        写 llms.txt、docs/TODOS-format.md
 │
 └─ 否 ─▶ 每个要生成的 Skill：替换占位（SECTION 内联分段）─▶ 宿主改写（先换路径，再改写 Skill 调用名）─▶ 加生成标记
             ├─ AGY ─▶ 统一 LF → 替换安装路径 → 按正文和整文件预算计量 → 超限时保持结构完整，块外空行独立分配，生成有序索引和引用块，独立块或索引超限则报错
             ├─ 输出目录指回同一 Claude Skill 目录 ─▶ 跳过主文件和元数据，不计入已构建或已比对的 Skill 数
             └─ 否则 ─▶ 写 SKILL.md（Codex 另写 agents/openai.yaml，AGY 按需写 references/part-NN.md）
          AGY 写 plugin.json、hooks.json 和 rules/AGENTS.md
          --dry-run：技能循环结束后按目录名排序核对不再生成的目录，只收集符合分支表归属条件的 orphan
          普通构建：打印每个 SKILL.md 和 AGY 引用块的行数、估算 token 和总计
          写 llms.txt、docs/TODOS-format.md
 │
上面每个“写”在 --dry-run 时只与磁盘比较，不写盘；160000 字节提醒不影响结果，--dry-run 也打印
生成技能文件时报错 ─▶ 构建停止，llms.txt、docs/TODOS-format.md 不写
 │
--dry-run：全部一致 ─▶ 打印汇总，退出 0；有不一致、缺文件或 orphan ─▶ 列出，退出 1
```

替换占位（`renderTemplate`）：

```text
匹配 {{名字}} 或 {{名字:参数}}（参数只能是字母、数字、下划线、短横线）
 ├─ 注册表里没有这个名字（只认注册表自己的名字，不认原型链上的）─▶ 报错
 └─ 有 ─▶ 调用对应生成器
反复替换直到没有变化，最多 6 轮
仍有 {{ ─▶ 报错（列出带参或无参占位名，残缺括号报格式错误）
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 被测试或其他脚本导入 | 保留默认模型选择，不读取调用方的命令行选项，不构建、不读写产物 | 仅在直接运行时取构建参数和执行主流程 | 导入者自带同名选项也能继续运行，产物不变 |
| 主模板或 Claude 独立分段使用 CRLF 换行 | 读入时统一成 LF，再核对和解析 | `readTemplate` | 同一模板用 CRLF 和 LF 两种换行生成的产物完全相同 |
| [技能目录发现规则](gen-llms-txt.md#purpose)排除的目录 | 不当作技能目录，不参与构建 | 找模板时 | 这些目录里的 `SKILL.md.tmpl` 不进入构建 |
| 三家主模板 | 全量生成 29 个 Skill | `templateDirectories` | `test/host-suppression.test.ts`、`test/agy-generation.test.ts` |
| 不设 `PARAX_HOST` 或设为 `claude` | 在指定输出根生成 Claude 版，默认使用仓库根 | `main()` 的 Claude 分支 | `test/build-idempotency.test.ts`：两次构建字节相同，和仓库里的产物一致，生成标记在 frontmatter 之后 |
| Claude 分段模板 | 读入时将 CRLF 统一为 LF，按所属 Skill 的上下文渲染、改写 Skill 调用名，第一行加生成标记，写 `sections/*.md` | `main()` 的分段循环 | `test/build-idempotency.test.ts`：分段产物两次构建字节相同并与仓库一致 |
| Claude 分段模板里 `{{PREAMBLE}}` 超过一次 | 报错，构建停止 | 分段替换占位之前 | 分段模板写两次 `{{PREAMBLE}}` 时构建失败 |
| `PARAX_HOST=codex` | 校验宿主配置后生成 Codex 版，包括 codex Skill，另写 `agents/openai.yaml` | `buildExternalSkill` | `test/gen-skill-docs.test.ts`：在临时目录生成带前缀的 Skill 和元数据，包含 parax-codex |
| `PARAX_HOST=agy` | 生成插件清单、四组原生 Hook、路由和带前缀的 Skill | `agyPlugin`、`buildExternalSkill` | `test/agy-generation.test.ts` 实跑 `agy plugin validate --strict --json` |
| AGY 安装与离线构建 | 替换已提供的安装路径再计量；两根齐全时按实际限制，离线预留 1,024 字节 | `agyDocuments` | 变更两根长度，检查正文和跨 Skill 引用 |
| AGY 成品超限 | 入口正文上限 24,000 字节；每个 Skill 入口文件和引用块上限 46,080 字节、800 行。超限正文完整移到有序引用块，独立计算空行，不拆普通与列表围栏、缩进代码、引用表格、命令替换、续行命令和 heredoc；单块或索引仍超限则报错 | `agyBlocks`、`agyDocuments` | 核对 UTF-8、行数、顺序、拼回原文和超大围栏失败 |
| 外部宿主没指定 `PARAX_GENERATED_ROOT` | 报错，退出 1，不写盘 | 宿主配置校验后、准备公共内容和读取模板前 | `test/gen-skill-docs.test.ts`：Codex 和 AGY 都在读取模板前失败，仓库里不写宿主目录 |
| Codex 和 AGY 遇到 `SECTION` | 内联分段并继续解析其中的占位，输出 `SKILL.md` 时统一成 LF | `genSection`（[gen-sections](resolvers/gen-sections.md#flow)） | `test/section-mechanism.test.ts` 核对 Codex 和 AGY 内联分段和嵌套占位；`test/host-suppression.test.ts` 核对 AGY Review 的内联对抗评审内容 |
| 未知构建选项 | 报出选项名，退出 1，不写盘 | 直接运行时解析参数 | `test/gen-skill-docs.test.ts`：拼错选项或传入未登记选项时输出目录保持为空 |
| 外部宿主的输出目录指回同一源 Skill 目录 | 跳过该 Skill 的主文件和元数据，打印跳过说明，不计入已构建或已比对的 Skill 数 | 按目录判断，无需先有 Claude 主文件 | 原构建遇到回指目录时保留 Claude 产物；主文件尚未生成时也能认出同一目录 |
| 三家宿主写 `llms.txt` 和 `docs/TODOS-format.md` | 内容在构建开始时生成；普通构建等本次的技能文件都写完后才写入，生成技能文件时报错就不写；`--dry-run` 与磁盘比较 | `main()` 两个分支在技能文件之后的公共产物写入 | `test/gen-skill-docs.test.ts`：Codex 临时构建写出两个公共文件，模板含未知占位时构建失败且公共文件保持原样；`test/llms-txt-shape.test.ts`：已提交的 `llms.txt` 与模板一致 |
| 非 Claude 宿主配置不合法 | 列出 `host-config [<宿主>]: ...` 错误，退出 1 | `validateHostConfig` 与 `main()` | `test/host-config.test.ts`、`test/gen-skill-docs.test.ts`：各类非法配置返回错误并使构建入口退出 1 |
| 未知宿主 | 报错退出 | `getHostConfig` | `test/host-machinery.test.ts`：拒绝未知宿主和原型链上的名字 |
| `--model` 传入合法模型，或没给值、值不认识 | 合法值覆盖宿主默认模型；缺值或未知模型报错，退出 1，不写盘 | `MODEL_OVERRIDE` | `test/gen-skill-docs.test.ts`：合法模型覆盖生效，缺值和未知模型都在构建前退出 |
| `--catalog-mode` 没给值或值不认识 | 报错，退出 1，不写盘 | 参数解析 | 缺值和非法值都在构建前退出 |
| `--catalog-mode=trim`（默认），简介满足裁短条件 | frontmatter 只留第一句，写回值保持合法 YAML（需要时加引号），完整首句之后的用途说明移入 `## When to invoke this skill`；只有一个长句时只留节标题 | Claude 产物加生成标记之后 | 长简介被裁短，短简介不变；第一句含冒号加空格时写回后仍是合法 YAML |
| `--catalog-mode=full`，或简介不满足裁短条件 | 保留完整简介 | 同上 | `full` 构建保留完整简介 |
| 前言等级非完整合法整数（仅限 1 或 2）、和固定表不符、Skill 没登记、登记了却没有生产模板、`{{PREAMBLE}}` 个数和固定表要求不符（用前言的恰好一次，不用的零次） | 列出全部错误，退出 1 | `readTier`、`skillPreambleContractErrors`、`main()` | `test/gen-skill-docs.test.ts`：拒绝 `2.5`、`2junk` 等非法完整值，核对等级不符、占位个数、未登记和缺生产模板退出 1；沙盒中执行 `--dry-run` 核对所有生产模板与固定表 |
| 复核占位 | 三家都按注册项渲染 | `renderTemplate` | `test/host-suppression.test.ts`：核对本家派发与外审步骤 |
| 占位名不在注册表，包括原型链上的名字 | 报错 | 同上 | `test/gen-skill-docs.test.ts`：未知名字和 `constructor` 都报错 |
| 6 轮后仍有 `{{` | 报错，列出残留的带参或无参占位名（残缺括号报格式错误） | 同上 | `test/gen-skill-docs.test.ts`：残留带参占位和残缺括号都报错 |
| Claude：本次不生成的 Skill（主模板已删），旧 `SKILL.md` 的生成标记紧跟在 frontmatter 后面（没有 frontmatter 时在第一行） | `--dry-run` 列为 orphan 并失败；由维护者删除 | `reconcileClaudeOrphans`（只读报告）、`hasGeneratedHeader` | `test/gen-skill-docs.test.ts`：用普通构建与 `--dry-run` 核对旧主文件、分段的归属和内容 |
| Claude：分段 `.md` 没有对应的 `.md.tmpl`，或所属 Skill 本次不生成，且第一行是生成标记 | 同上 | 同上 | 同上 |
| Claude：非构建生成的文件（没有生成标记，或标记未处于构建写入位置） | 只读检查不列为 orphan | 同上 | 同上 |
| 外部宿主：输出目录里有不再生成的目录，其中 `SKILL.md` 的生成标记位于 frontmatter 后或无 frontmatter 时的第一行，名字以 `parax-` 开头或是现有 Skill 名 | `--dry-run` 列为 orphan 并失败；由维护者删除；先按目录名筛选，只读取候选目录的主文件 | `main()` 的 外部宿主检查段 | `test/gen-skill-docs.test.ts`：只读检查只列出自己生成的旧目录，普通构建不改动它们 |
| 外部宿主：手写目录、空目录或只在正文引用生成标记 | 只读检查不列为 orphan | `hasGeneratedHeader` 和 外部宿主检查段 | `test/gen-skill-docs.test.ts`：两种模式保留手写内容和空目录 |
| `--dry-run` 且全部一致 | 打印汇总，退出 0 | `main()` | `test/skill-check-freshness.test.ts`：生成文件都和模板一致 |
| `--dry-run` 且有不一致、缺文件或 orphan | 列出，退出 1，不写盘 | `main()` | `test/gen-skill-docs.test.ts`：缺失的产物被报告且不写盘；`test/skill-check-freshness.test.ts`：手改的文件判为过期 |
| 普通构建处理完技能文件 | 写 `llms.txt` 和 `docs/TODOS-format.md` 之前，打印每个 SKILL.md、Claude 分段和 AGY 引用块的行数、估算 token 和总计 | 技能循环之后、公共文件写入之前 | `test/gen-skill-docs.test.ts`：构建输出含逐项与总计，且出现在公共文件写入之前 |
| 任一 SKILL.md 超过 160000 字节 | 打印提醒，不影响结果；普通构建和 `--dry-run` 都打印，跳过写入的 Skill 也检查 | 生成每个文件时 | `test/gen-skill-docs.test.ts`：超限时出现提醒，退出码不变 |

## Dependencies

`scripts/resolvers/index.ts` 的 RESOLVERS 和 BuildContext；`hosts/index.ts` 的宿主配置；`scripts/host-config.ts` 的配置校验；`scripts/host-docs.ts` 的宿主名称、frontmatter、路径和元数据改写；`scripts/models.ts` 的模型类别；`scripts/gen-llms-txt.ts` 的索引内容、[技能目录发现规则](gen-llms-txt.md#purpose)和有主模板的技能名单（`skillDirectories`、`templateDirectories`）；`scripts/resolvers/gen-todos-policy.ts` 的 `genTodosFormat`；`lib/platform/skill-routing-rules.ts` 的 AGY 路由；`lib/file-write.ts` 的原子写入。模板和分段来自 `skills/`，三家宿主共用同一模板源。规则分别见 [host-docs](host-docs.md#flow)、[gen-sections](resolvers/gen-sections.md#flow)、[Preamble](resolvers/gen-preamble.md#purpose)。

## Tests

`test/gen-skill-docs.test.ts`、`test/agy-generation.test.ts`；另见 `test/build-idempotency.test.ts`、`test/host-machinery.test.ts`、`test/resolver-ask-user-format.test.ts`、`test/section-mechanism.test.ts`、`test/host-suppression.test.ts`、`test/skill-check-freshness.test.ts`、`test/resolver-render-matrix.test.ts`。
