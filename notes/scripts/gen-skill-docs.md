# gen-skill-docs

`scripts/gen-skill-docs.ts`

## Purpose

构建入口。读每个 Skill 的模板（`skills/` 下有 `SKILL.md.tmpl` 的目录，跳过以 `.` 开头的目录和 `node_modules`、`.git`、`dist`），把 `{{占位}}` 换成生成器写出的文字，按宿主写出最终的 Skill 文件。`bun run build` 和 `bun run skill:check` 都经过它（`package.json` 的 `build`、`skill:check`）。

- 直接运行 `scripts/gen-skill-docs.ts` 时才读取命令行参数并构建。`--model` 和 `--catalog-mode` 按完整名称和值解析，支持 `--选项 值` 和 `--选项=值` 两种写法。导入模块只提供函数，不解析调用方的参数，也不读写产物。
- 读主模板和分段模板时都先把 Windows 换行（CRLF）统一成普通换行（LF），再核对前言等级、解析 frontmatter 和替换占位；同一份模板不管用哪种换行检出，生成结果都一样。
- Claude（默认；`PARAX_HOST` 不设或设为 `claude`）：在仓库里写 `skills/<名字>/SKILL.md`、`skills/<名字>/sections/*.md`、`llms.txt`、`docs/TODOS-format.md`。先处理全部入选的主文件，再处理这些 Skill 的分段。分段沿用所属主文件的 Skill 名、前言等级、宿主和模型。
- Codex（`PARAX_HOST=codex`）：写到 `PARAX_GENERATED_ROOT` 指定目录下的 `.agents/skills/parax-<名字>/SKILL.md` 和 `agents/openai.yaml`；没指定就报错退出，不往仓库里写。安装和检查时由调用方新建临时目录作为这个输出目录，产物不提交，安装流程从临时目录取走生成的技能，检查规则见 [skill-check](skill-check.md#flow)。跳过 codex 这个 Skill（`hosts/codex.ts`）；解析 `SECTION` 时把所引用的分段内联进 `SKILL.md`（[gen-sections](resolvers/gen-sections.md#flow)）；同样写 `llms.txt` 和 `docs/TODOS-format.md`。某个 Skill 的输出位置经符号链接（文件系统里指向另一个位置的链接）指回 Claude 版产物时，跳过它的主文件和元数据，免得覆盖 Claude 版。
- 两个宿主都在构建开始时生成 `llms.txt` 和 `docs/TODOS-format.md` 的内容，等本次的技能文件都写完后才写入这两个文件；生成技能文件时报错，构建停止，这两个文件不写。
- 两个宿主都先按宿主配置的生成名单确定本次要生成的 Skill（规则见 [host-config](host-config.md#purpose)）；Claude 的主文件和所属分段一起按这份名单生成。
- 宿主改写（Skill 名、调用写法、frontmatter、路径、元数据和安全 Skill 说明）按 [host-docs](host-docs.md#flow) 执行。Claude 主文件和分段在替换占位后先按宿主配置替换工具名再改写 Skill 调用名；外部宿主在路径替换之后再按宿主配置替换工具名。
- `--dry-run`：只比对、不写盘，有不一致就列出来并失败。重建时沿用本次宿主和构建选项，去掉 `--dry-run`；主文件的生成标记后会提示沿用原宿主和构建选项，Codex 还会提示沿用同一 `PARAX_GENERATED_ROOT`。只有标为 orphan 的退役项由维护者手动删除。
- `--model`：指定模型类别，决定前言里追加哪一份模型补充规则；不指定时用宿主配置的默认值。
- `--catalog-mode`：`trim`（默认）或 `full`，只作用于 Claude 产物的简介，只在构建命令上使用。`trim`：按 YAML 字段 `description` 的字符串内容计算长度和断句。简介不少于 120 个字符、且裁短后缩短超过 20 个字符时，frontmatter 只留第一句（从简介开头找第一个后面跟着空白、或正好在全文末尾的句号、问号或感叹号，取到这里为第一句；找不到就取前 20 个词；第一句超过 200 个字符时截短并加 `...`），只有完整首句之后的文字才放进生成标记后的 `## When to invoke this skill` 一节。简介只有一个长句时，这一节只留标题，首句截掉的部分不移入正文。裁短后的说明写回 `description` 时必须是合法的 YAML 字符串：不加引号会被 YAML 读错的（比如含“冒号加空白”或以冒号结尾、含“空白加 #”或 `...`、以 YAML 标记字符开头），加引号并转义；其他原样写。`full`：保留完整简介，用于排查 Skill 选错。
- 退役产物：生成标记位于规定位置、但本次不再生成的旧文件或目录。Claude 是本次不生成的 Skill（主模板已删或被宿主名单排除）留下的旧 `SKILL.md` 和分段，以及分段模板已删后留下的旧分段文件；外部宿主是本次不生成的 Skill 留下的目录。具体识别条件见分支表，主文件用 LF 或 CRLF 换行时按同一位置识别生成标记。退役产物由维护者删除；`--dry-run` 把它们列为 orphan 并失败。手写文件和目录不算退役产物。
- 普通构建处理完本次的技能文件后、写 `llms.txt` 和 `docs/TODOS-format.md` 之前，按行数从多到少列出每个 SKILL.md 和分段文件的行数和估算 token（字符数除以 4），再给总计。每个 SKILL.md 生成后检查大小，超过 160000 字节就打印提醒，跳过写入的也检查；普通构建和 `--dry-run` 都打印，不影响结果。

`SKILL_PREAMBLE_TIERS` 固定各主模板的前言等级。29 个主模板中，bdd、careful、checklists、config、freeze、tdd、unfreeze、upgrade 共 8 个不用前言；`browse` 用一级，其余 20 个用二级，包括 `plan-case-review`。前言内容见 [Preamble](resolvers/gen-preamble.md#purpose)。固定表登记的每个 Skill 都必须有对应的生产主模板。用前言的主模板在开头的 frontmatter 声明 `preamble-tier`，完整值只接受 1 或 2，须与固定表一致；`{{PREAMBLE}}` 恰好出现一次。不用前言的主模板省略该字段和占位。正文示例里的 `preamble-tier` 不算声明。Claude 独立分段里的 `{{PREAMBLE}}` 最多出现一次，超过就报错。

## Flow

```text
直接运行脚本？ ──否（被导入）──▶ 只提供函数，不构建
 │
读参数：--dry-run、--model、--catalog-mode ──值缺失或不认识──▶ 报错，退出 1
 │
按 PARAX_HOST 取宿主配置 ──未知宿主──▶ 报错退出
 │
外部宿主先校验配置 ──有错──▶ 列出错误，退出 1
 │
外部宿主检查 PARAX_GENERATED_ROOT ──未指定──▶ 报错，退出 1，不读模板、不写盘
 │
生成 llms.txt 和 docs/TODOS-format.md 的内容
 │
找出 skills/ 下有 SKILL.md.tmpl 的目录（跳过以 . 开头的目录和 node_modules、.git、dist）
 │
读主模板，CRLF 换行统一成 LF
 │
核对完整的前言等级值、固定等级表（含固定表登记项是否有生产模板）和 {{PREAMBLE}} 个数 ──非法或不符──▶ 列出全部错误，退出 1
 │
按宿主配置的生成名单确定本次要生成的 Skill
 │
宿主是 Claude？
 ├─ 是 ─▶ --dry-run 先收集退役产物：本次不生成的旧主文件或分段，以及已删模板的旧分段；只认各自写入位置的生成标记
 │        每个要生成的 Skill：替换占位 ─▶ 按宿主配置替换工具名 ─▶ 改写 Skill 调用名 ─▶ 处理 frontmatter ─▶ 在 frontmatter 后加生成标记 ─▶ 按 --catalog-mode 处理简介 ─▶ 写 SKILL.md ─▶ 超过 160000 字节就打印提醒
 │        全部入选主文件处理完后，再按排序处理这些 Skill 的每个分段模板：CRLF 换行统一成 LF ─▶ {{PREAMBLE}} 超过一次 ─▶ 报错；否则按所属 Skill 的上下文替换占位 ─▶ 按宿主配置替换工具名 ─▶ 改写 Skill 调用名 ─▶ 第一行加生成标记 ─▶ 写 sections/*.md
 │        普通构建：打印每个 SKILL.md 和分段文件的行数、估算 token 和总计
 │        写 llms.txt、docs/TODOS-format.md
 │
 └─ 否 ─▶ 每个要生成的 Skill：替换占位（SECTION 内联分段）─▶ 宿主改写（先换路径，再换工具名）─▶ 加生成标记 ─▶ 检查主文件大小，超限只提醒
             ├─ 输出目录指回同一 Claude Skill 目录 ─▶ 跳过主文件和元数据，不计入已构建或已比对的 Skill 数
             └─ 否则 ─▶ 写 SKILL.md（Codex 另写 agents/openai.yaml）
          --dry-run：技能循环结束后按目录名排序核对不再生成的目录，只收集符合分支表归属条件的 orphan
          普通构建：打印每个 SKILL.md 的行数、估算 token 和总计
          写 llms.txt、docs/TODOS-format.md
 │
上面每个“写”在 --dry-run 时只与磁盘比较，不写盘；超限提醒不影响结果，--dry-run 也打印
生成技能文件时报错 ─▶ 构建停止，llms.txt、docs/TODOS-format.md 不写
 │
--dry-run：全部一致 ─▶ 打印汇总，退出 0；有不一致、缺文件或 orphan ─▶ 列出，退出 1
```

替换占位（`renderTemplate`）：

```text
匹配 {{名字}} 或 {{名字:参数}}（参数只能是字母、数字、下划线、短横线）
 ├─ 宿主屏蔽了这个名字 ─▶ 换成空
 ├─ 注册表里没有这个名字（只认注册表自己的名字，不认原型链上的）─▶ 报错
 └─ 有 ─▶ 调用对应生成器
反复替换直到没有变化，最多 6 轮
仍有 {{ ─▶ 报错（列出带参或无参占位名，残缺括号报格式错误）
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 被测试或其他脚本导入 | 保留默认模型选择，不读取调用方的命令行选项，不构建、不读写产物 | 仅在直接运行时取构建参数和执行主流程 | 导入者自带同名选项也能继续运行，产物不变 |
| 主模板或分段模板是 CRLF 换行 | 读入时统一成 LF，再核对和解析 | `readTemplate` | 同一模板用 CRLF 和 LF 两种换行生成的产物完全相同 |
| `skills/` 下以 `.` 开头的目录，或 `node_modules`、`.git`、`dist` | 不当作技能目录，不参与构建 | 找模板时 | 这些目录里的 `SKILL.md.tmpl` 不进入构建 |
| 宿主配置给了生成名单 | 只生成名单里的 Skill，再去掉排除的；Claude 的主文件和分段一起筛 | 技能循环之前 | 被排除的 Skill 不生成主文件和分段 |
| 不设 `PARAX_HOST` 或设为 `claude` | 在仓库里生成 Claude 版 | `main()` 的 Claude 分支 | `test/build-idempotency.test.ts`：两次构建字节相同，和仓库里的产物一致，生成标记在 frontmatter 之后 |
| Claude 分段模板 | 读入时将 CRLF 统一为 LF，按所属 Skill 的上下文渲染、替换工具名与调用名，第一行加生成标记，写 `sections/*.md` | `main()` 的分段循环 | `test/build-idempotency.test.ts`：分段产物两次构建字节相同并与仓库一致 |
| Claude 分段模板里 `{{PREAMBLE}}` 超过一次 | 报错，构建停止 | 分段替换占位之前 | 分段模板写两次 `{{PREAMBLE}}` 时构建失败 |
| `PARAX_HOST=codex` | 校验宿主配置后生成 Codex 版，跳过 codex Skill，另写 `agents/openai.yaml` | `buildExternalSkill` | `test/gen-skill-docs.test.ts`：在临时目录生成带前缀的 Skill 和元数据，没有 parax-codex |
| 外部宿主没指定 `PARAX_GENERATED_ROOT` | 报错，退出 1，不写盘 | 宿主配置校验后、准备公共内容和读取模板前 | 不设输出目录时 Codex 构建失败，仓库里不出现 `.agents` |
| Codex 遇到 `SECTION` | 把分段模板内联进 `SKILL.md`，继续解析其中占位 | `genSection`（[gen-sections](resolvers/gen-sections.md#flow)） | `test/section-mechanism.test.ts`：Codex 内联分段并解析嵌套占位 |
| 宿主配置了工具名映射 | Claude 在替换占位后、调用名改写前替换工具名；外部宿主在路径替换之后再替换工具名 | `applyToolRewrites` | 路径和工具名映射有重叠时，按先路径后工具名得到结果 |
| 外部宿主的输出目录指回同一源 Skill 目录 | 跳过该 Skill 的主文件和元数据，打印跳过说明，不计入已构建或已比对的 Skill 数 | 按目录判断，无需先有 Claude 主文件 | 原构建遇到回指目录时保留 Claude 产物；主文件尚未生成时也能认出同一目录 |
| 两宿主写 `llms.txt` 和 `docs/TODOS-format.md` | 内容在构建开始时生成；普通构建等本次的技能文件都写完后才写入，生成技能文件时报错就不写；`--dry-run` 与磁盘比较 | `main()` 两个分支在技能文件之后的公共产物写入 | `test/gen-skill-docs.test.ts`：Codex 临时构建写出两个公共文件；`test/llms-txt-shape.test.ts`：已提交的 `llms.txt` 与模板一致；模板含未知占位时构建失败，两个公共文件保持原样 |
| 非 Claude 宿主配置不合法 | 列出 `host-config [<宿主>]: ...` 错误，退出 1 | `validateHostConfig` 与 `main()` | `test/host-config.test.ts`、`test/gen-skill-docs.test.ts`：各类非法配置返回错误并使构建入口退出 1 |
| 未知宿主 | 报错退出 | `getHostConfig` | `test/host-machinery.test.ts`：拒绝未知宿主和原型链上的名字 |
| `--model` 传入合法模型，或没给值、值不认识 | 合法值覆盖宿主默认模型；缺值或未知模型报错，退出 1，不写盘 | `MODEL_OVERRIDE` | `test/gen-skill-docs.test.ts`：合法模型覆盖生效，缺值和未知模型都在构建前退出 |
| `--catalog-mode` 没给值或值不认识 | 报错，退出 1，不写盘 | 参数解析 | 缺值和非法值都在构建前退出 |
| `--catalog-mode=trim`（默认），简介满足裁短条件 | frontmatter 只留第一句，写回值保持合法 YAML（需要时加引号），完整首句之后的用途说明移入 `## When to invoke this skill`；只有一个长句时只留节标题 | Claude 产物加生成标记之后 | 长简介被裁短，短简介不变；第一句含冒号加空格时写回后仍是合法 YAML |
| `--catalog-mode=full`，或简介不满足裁短条件 | 保留完整简介 | 同上 | `full` 构建保留完整简介 |
| 前言等级非完整合法整数（仅限 1 或 2）、和固定表不符、Skill 没登记、登记了却没有生产模板、`{{PREAMBLE}}` 个数和固定表要求不符（用前言的恰好一次，不用的零次） | 列出全部错误，退出 1 | `readTier`、`skillPreambleContractErrors`、`main()` | `test/gen-skill-docs.test.ts`：拒绝 `2.5`、`2junk` 等非法完整值，核对等级不符、占位个数、未登记和缺生产模板退出 1；`test/preamble.test.ts`：每个真实 Skill 符合固定表 |
| 占位被宿主屏蔽 | 换成空 | `renderTemplate` | `test/gen-skill-docs.test.ts`：宿主屏蔽的占位换成空 |
| 占位名不在注册表，包括原型链上的名字 | 报错 | 同上 | `test/gen-skill-docs.test.ts`：未知名字和 `constructor` 都报错 |
| 6 轮后仍有 `{{` | 报错，列出残留的带参或无参占位名（残缺括号报格式错误） | 同上 | `test/gen-skill-docs.test.ts`：残留带参占位和残缺括号都报错 |
| Claude：本次不生成的 Skill（主模板已删或被宿主名单排除），旧 `SKILL.md` 的生成标记紧跟在 frontmatter 后面（没有 frontmatter 时在第一行） | `--dry-run` 列为 orphan 并失败；由维护者删除 | `reconcileClaudeOrphans`（只读报告）、`hasGeneratedHeader` | `test/host-machinery.test.ts`：只读检查只列出生成的旧 Skill 与分段，普通构建不改动它们 |
| Claude：分段 `.md` 没有对应的 `.md.tmpl`，或所属 Skill 本次不生成，且第一行是生成标记 | 同上 | 同上 | 同上 |
| Claude：非构建生成的文件（没有生成标记，或标记未处于构建写入位置） | 只读检查不列为 orphan | 同上 | 同上 |
| Codex：输出目录里有不再生成的目录，其中 `SKILL.md` 的生成标记位于 frontmatter 后或无 frontmatter 时的第一行，名字以 `parax-` 开头或是现有 Skill 名 | `--dry-run` 列为 orphan 并失败；由维护者删除；先按目录名筛选，只读取候选目录的主文件 | `main()` 的 Codex 检查段 | `test/gen-skill-docs.test.ts`：只读检查只列出自己生成的旧目录，普通构建不改动它们 |
| Codex：手写目录、空目录或只在正文引用生成标记 | 只读检查不列为 orphan | `hasGeneratedHeader` 和 Codex 检查段 | `test/gen-skill-docs.test.ts`：两种模式保留手写内容和空目录 |
| `--dry-run` 且全部一致 | 打印汇总，退出 0 | `main()` | `test/skill-check-freshness.test.ts`：生成文件都和模板一致 |
| `--dry-run` 且有不一致、缺文件或 orphan | 列出，退出 1，不写盘 | `main()` | `test/gen-skill-docs.test.ts`：缺失的产物被报告且不写盘；`test/skill-check-freshness.test.ts`：手改的文件判为过期 |
| 普通构建处理完技能文件 | 写 `llms.txt` 和 `docs/TODOS-format.md` 之前，打印每个 SKILL.md 和分段文件的行数、估算 token 和总计 | 技能循环之后、公共文件写入之前 | 构建输出含逐项与总计，且出现在公共文件写入之前 |
| 任一 SKILL.md 超过 160000 字节 | 打印提醒，不影响结果；普通构建和 `--dry-run` 都打印，跳过写入的 Skill 也检查 | 生成每个文件时 | 超限时出现提醒，退出码不变 |

## Dependencies

`scripts/resolvers/index.ts` 的 RESOLVERS 和 BuildContext；`hosts/index.ts` 的宿主配置；`scripts/host-config.ts` 的配置校验；`scripts/host-docs.ts` 的宿主名称、frontmatter、路径和元数据改写；`scripts/models.ts` 的模型类别；`scripts/gen-llms-txt.ts` 的索引内容、技能目录发现规则和有主模板的技能名单（`skillDirectories`、`templateDirectories`）；`genTodosFormat` 的固定待办格式。模板和分段来自 `skills/`，两宿主共用同一模板源。规则分别见 [host-docs](host-docs.md#flow)、[gen-sections](resolvers/gen-sections.md#flow)、[Preamble](resolvers/gen-preamble.md#purpose)。

## Tests

`test/gen-skill-docs.test.ts`（单独测试）；另见 `test/build-idempotency.test.ts`、`test/host-machinery.test.ts`、`test/preamble.test.ts`、`test/section-mechanism.test.ts`、`test/host-suppression.test.ts`、`test/skill-check-freshness.test.ts`、`test/resolver-render-matrix.test.ts`。
