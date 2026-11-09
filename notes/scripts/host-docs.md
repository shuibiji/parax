# host-docs

`scripts/host-docs.ts`

## Purpose

把模板渲染出来的 Skill 文字改写成各宿主需要的样子：Skill 名字、Skill 调用写法、frontmatter、Codex 版的安全 Skill 说明、Codex 元数据和路径。这些函数只处理传入的文字和配置，返回改写结果，不读写文件；需要警告时打印警告。

谁在用：

- 构建入口 `scripts/gen-skill-docs.ts`：用了全部改写函数。
- `scripts/gen-llms-txt.ts`：读 Skill 的名字和说明。
- `setup.ts`、`bin/parax-doctor.ts`、`bin/parax-platform-detect.ts`：只用取 Skill 名字的两个函数。

## Flow

构建 Codex 版时的调用顺序（`scripts/gen-skill-docs.ts` 的 `buildExternalSkill`）：

```text
渲染好的文字
 ─▶ careful、freeze、unfreeze：把 Claude 钩子的说明换成 Codex 钩子的说明（rewriteCodexSafetySkill）
 ─▶ 跨 Skill 路径改成安装后的位置（rewriteCrossSkillPaths）
 ─▶ 按宿主配置逐条替换路径（applyPathRewrites）
 ─▶ Skill 调用写法改成 $parax-<名字>（rewriteCodexSkillInvocations）
 ─▶ frontmatter 的 name 改成带前缀的名字（rewriteSkillFrontmatterName）
 ─▶ 按宿主规则整理 frontmatter（transformFrontmatter）
 ─▶ 另写 agents/openai.yaml：显示名（formatOpenAIDisplayName）、短说明（condenseOpenAIShortDescription）、内容（generateOpenAIYaml）
```

构建 Claude 版时：渲染好的文字 ─▶ Skill 调用写法改成 `/parax:<名字>`（`rewriteClaudeSkillInvocations`）─▶ 整理 frontmatter。

各函数的规则：

```text
externalSkillName：已经是 parax- 开头就原样返回，否则加 parax- 前缀
generatedSkillName：宿主要求加前缀（install.prefixable）才加

Skill 调用改写（长名字先改，避免 plan 先吃掉 plan-review）
 ├─ Claude：/parax-<名字> ─▶ /parax:<名字>
 └─ Codex：/parax-<名字> 和 /parax:<名字> ─▶ $parax-<名字>
 后面紧跟小写字母、数字、. _ / - 的不改：保护 /parax-plan.ts、/parax-planner 这类文件名和更长的名字。
 所以模板和生成器里提到 Skill 时一律写成 /parax-<名字>，裸写的 /plan 这类名字不会被改写；调用名后面要接英文句点 `.` 的，先用反引号把调用名括起来。

rewriteSkillFrontmatterName：只改 frontmatter 里的 name 行；没有 frontmatter 或没有 name 行就原样返回

extractNameAndDescription：从 frontmatter 读 name 和 description；description 可以写在同一行，也可以用 |、|-、>、>- 写成多行块；读取块中的实际说明并保留正文换行，空块的说明为空；没有 frontmatter 就返回两个空字符串

transformFrontmatter
 ├─ denylist（Claude）：逐个删掉 stripFields 里的字段行（Claude 删 preamble-tier），其余原样保留
 └─ allowlist（Codex）：重新写 frontmatter
      先写 name 和多行块形式的 description
      再加 extraFields
      再加 conditionalFields 里条件成立的字段
      再加 keepFields 里除 name、description 以外的字段（值可以跨多行）
      再加 renameFields 改名后的字段（值可以跨多行）
      description 超过 descriptionLimit：
        ├─ descriptionLimitBehavior 不设或为 error ─▶ 报错，要求压缩模板里的说明
        └─ warn ─▶ 打印警告，照常输出

rewriteCodexSafetySkill：careful、freeze、unfreeze 各有固定的几段要换；每段原文必须恰好出现一次，找不到或出现两次都报错；其他 Skill 原样返回
 替换后的说明按 [Careful](../careful-doc.md)、[Freeze](../freeze-doc.md)、[Unfreeze](../unfreeze-doc.md) 合同对 Codex 的规定写

formatOpenAIDisplayName：按 - 分段，每段首字母大写；parax、bdd、html、qa、tdd、ux 用固定写法（ParaX、BDD、HTML、QA、TDD、UX）

condenseOpenAIShortDescription：取第一段，空白合并成一个空格
 ├─ 少于 25 个字符 ─▶ 报错
 ├─ 不超过 64 个字符 ─▶ 原样返回
 └─ 更长 ─▶ 取前 61 个字符：最后一个空格不早于第 25 个字符就在那里截断，否则保留这 61 个字符；末尾加 ...，结果在 25 到 64 个字符之间

generateOpenAIYaml：写 display_name、short_description、default_prompt（Use $<名字> for this task.）和 allow_implicit_invocation: true

rewriteCrossSkillPaths：${PARAX_ROOT}/skills/<名字>/SKILL.md ─▶ <安装目录>/<生成的名字>/SKILL.md
  安装目录：优先用 ${PARAX_SKILLS_ROOT}；没设就用 $HOME 下的 globalSkillRoot；没有这项配置就用 globalRoot 的上一级目录

applyPathRewrites：按宿主配置的顺序逐条做字面替换
 ├─ Claude：没有替换项
 └─ Codex：先把 ${PARAX_ROOT} 换成 ${PARAX_ROOT:-$HOME/.codex/parax}，再把 .claude/skills 换成 .agents/skills，最后把项目说明文件 CLAUDE.md 换成 AGENTS.md
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 名字已带 `parax-` | 不重复加前缀 | `externalSkillName`（`:12`） | `test/host-docs.test.ts`：前缀只加一次 |
| 宿主不要求前缀 | 用原名 | `generatedSkillName`（`:25`） | `test/host-docs.test.ts`：按宿主要求决定前缀 |
| Claude 调用改写，名字有长有短 | 长名字先改，改成 `/parax:<名字>` | `rewriteClaudeSkillInvocations`（`:61`） | `test/host-docs.test.ts`：Claude 用插件命名空间，先改长名字 |
| Codex 调用改写，两种写法都有 | 都改成 `$parax-<名字>` | `rewriteCodexSkillInvocations`（`:74`） | `test/host-docs.test.ts`：Codex 两种写法都改成美元符号写法 |
| 调用后面紧跟小写字母、数字或 `. _ / -` | 不改 | 两个改写函数 | `test/host-docs.test.ts`：`/parax-plan.ts`、`/parax-plan.XXXXXX`、`/parax-planner` 保持不变 |
| 改 frontmatter 的 name | 只改 frontmatter 的 name 行；没有 frontmatter 或没有 name 就原样返回 | `rewriteSkillFrontmatterName`（`:100`） | `test/host-docs.test.ts`：只改 frontmatter 的 name 行 |
| description 是同一行、多行块、空块，或没有 frontmatter | 读取实际说明并保留块内正文换行；空块返回空说明，没有 frontmatter 返回两个空字符串 | `extractNameAndDescription`（`:120`） | `test/host-docs.test.ts`：读单行和四种多行块说明；`test/llms-txt-shape.test.ts`：空块按缺说明处理 |
| denylist | 删掉列出的字段，其余保留 | `transformFrontmatter`（`:168`） | `test/host-docs.test.ts`：denylist 删掉列出的字段 |
| allowlist | 只保留 name、description 和 keepFields | 同上 | `test/host-docs.test.ts`：allowlist 只按保留字段重写 |
| allowlist 配了 extraFields、conditionalFields、renameFields | 依次加上；改名字段的值可以跨多行 | 同上 | `test/host-docs.test.ts`：额外、条件和改名字段 |
| description 超长，error 或未设置 | 报错 | 同上 | `test/host-docs.test.ts`：超长报错 |
| description 超长，warn | 警告一次，照常输出 | 同上 | `test/host-docs.test.ts`：超长警告 |
| careful、freeze、unfreeze 的 Codex 版 | 换成三份 Skill 合同规定的 Codex 钩子说明 | `rewriteCodexSafetySkill`（`:289`） | `test/host-docs.test.ts`：三个安全 Skill 都换成 Codex 说明；说明内容与三份合同的 Codex 规定一致 |
| 要换的原文找不到或出现两次 | 报错 | `replaceRequired`（`:267`） | `test/host-docs.test.ts`：缺失或重复都报错 |
| 其他 Skill | 原样返回 | `rewriteCodexSafetySkill` | `test/host-docs.test.ts`：其他 Skill 不变 |
| 显示名 | 每段首字母大写，固定词用固定写法 | `formatOpenAIDisplayName`（`:398`） | `test/host-docs.test.ts`：固定词写法 |
| 短说明太短、正常、太长 | 报错、原样、在前 61 个字符里按词截断（没有合适空格就保留 61 个字符）后加 `...` | `condenseOpenAIShortDescription`（`:412`） | `test/host-docs.test.ts`：短说明长度范围 |
| 写 Codex 元数据 | 固定四项内容 | `generateOpenAIYaml`（`:439`） | `test/host-docs.test.ts`：写出调用元数据 |
| 跨 Skill 路径 | 指向安装后的 Skill 目录 | `rewriteCrossSkillPaths`（`:459`） | `test/host-docs.test.ts`：指向安装后的 Skill 目录 |
| 宿主路径替换 | 按顺序字面替换；Claude 没有替换项；Codex 先换运行时目录的写法，再把 `.claude/skills` 换成 `.agents/skills`，最后把 `CLAUDE.md` 换成 `AGENTS.md` | `applyPathRewrites`（`:485`） | `test/host-docs.test.ts`：按顺序替换路径；Codex 产物里的项目说明文件写作 `AGENTS.md` |

## Dependencies

`scripts/host-config.ts` 的 `HostConfig` 类型。

## Tests

`test/host-docs.test.ts`；另见 `test/host-machinery.test.ts` 的宿主文档改写部分、`test/skill-name-collision.test.ts`。
