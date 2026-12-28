# host-docs

`scripts/host-docs.ts`

## Purpose

把模板渲染出来的 Skill 文字改写成各宿主需要的样子：Skill 名字、Skill 调用写法、frontmatter、Codex 版的安全 Skill 说明、Codex 元数据和路径。外审禁读清单保留[仓库边界](../codex-doc.md)中与 `agents/openai.yaml` 并列的 `.claude/skills/` 原文。其余安装路径按宿主改写。路径改写还会读取 Codex 安装目录环境变量。各函数返回改写结果，不读写文件；需要警告时打印警告。

谁在用：

- [构建入口](gen-skill-docs.md#flow)：接收改写后的 Skill、分段和元数据内容，负责写入文件。
- [技能索引](gen-llms-txt.md#flow)：读原模板头部的名字和说明，并按索引的严格或非严格模式处理解析错误。
- `setup.ts`、`bin/parax-doctor.ts`：用 `externalSkillName` 和 `generatedSkillName` 取 Skill 名字，用 `claudeRuntimePaths` 安装和核对 Claude Hook 命令。

## Flow

构建 Codex 和 AGY 版时，`buildExternalSkill` 按源目录名和宿主配置取生成名。下图只列它对本模块的调用：

```text
渲染好的文字
 ─▶ 仅 Codex 的 careful、freeze、unfreeze：把 Claude 钩子的说明换成 Codex 钩子的说明（rewriteCodexSafetySkill）
 ─▶ 跨 Skill 路径改成安装后的位置（rewriteCrossSkillPaths）
 ─▶ 按宿主配置逐条替换路径（applyPathRewrites）
 ─▶ 按已知模板目录名改写调用：Codex 用 $parax-<名字>，AGY 用 /parax-<名字>
 ─▶ frontmatter 的 name 改成带前缀的名字（rewriteSkillFrontmatterName）
 ─▶ 按宿主规则整理 frontmatter（transformFrontmatter）
 ─▶ generation.generateMetadata 开启时：从加好生成标记的主文件头部读取说明，用生成名、显示名和短说明生成 agents/openai.yaml 的内容
```

构建 Claude 版时，主文件和独立分段都把调用名改成 `/parax:<名字>`；只有主文件随后整理 frontmatter。

三份安全 Skill 的 Codex 说明分别见 [Careful](../careful-doc.md#activation-and-lifecycle)、[Freeze](../freeze-doc.md#codex-activation)、[Unfreeze](../unfreeze-doc.md#host-and-session-behavior)。

各函数的规则：

```text
externalSkillName：已经是 parax- 开头就原样返回，否则加 parax- 前缀
generatedSkillName：宿主要求加前缀（install.prefixable）才加

Skill 调用改写（skillInvocationPattern 匹配已知完整名字，三种前缀均可识别）
 ├─ Claude ─▶ /parax:<名字>
 ├─ Codex ─▶ $parax-<名字>
 └─ AGY ─▶ /parax-<名字>
 路径里的目录名保持原样，例如 ~/.codex/skills/parax-plan。调用名后面紧跟单词字符、斜杠、短横线或点加单词字符时也不改，保留 /parax-plan.ts、/parax-planner 这类文件名和更长的名字。
 三家共用并需要改写的 Skill 调用写成 /parax-<名字>，裸写的 /plan 这类名字不会被改写；句末的英文句点保留。

rewriteSkillFrontmatterName：以独占一行（允许行尾水平空白）的 --- 结束头部，只改 frontmatter 里的 name 行；没有 frontmatter 或没有 name 行就原样返回

extractNameAndDescription：从 frontmatter 按标准 YAML 读取 name（去首尾空白）和 description（去末尾空白，纯空白返回空串）。支持单行标量、引号字符串以及 |、|-、>、>- 多行块（字面块 |、|- 保留换行，折叠块 >、>- 将单换行折叠为空格）；空块的说明为空，没有开头的 frontmatter 或头部未闭合就返回两个空字符串。头部已闭合但 YAML 语法有误时，直接抛出 Bun.YAML.parse 的解析错误

transformFrontmatter：以独占一行（允许行尾水平空白）的 --- 结束头部。没有开头的 frontmatter 或头部未闭合时原样返回；两种模式都保留正文
 ├─ denylist（Claude）：不解析 YAML，按行用正则删除 stripFields 指定的字段行（Claude 删 preamble-tier），返回剩余头部和原正文
 └─ allowlist（Codex、AGY）：调用 extractNameAndDescription 解析头部，解析错误直接抛出；成功后重写 frontmatter
      先写 name 和多行块形式的 description
      再加 keepFields 里除 name、description 以外的字段（值可以跨多行）
      description 超过 descriptionLimit（Codex 为 1024 个字符）：
        ├─ descriptionLimitBehavior 不设或为 error ─▶ 报错，要求压缩模板里的说明
        └─ warn ─▶ 打印警告，照常输出

rewriteCodexSafetySkill：careful、freeze、unfreeze 各有固定的几段要换；每段原文必须恰好出现一次，找不到或出现两次都报错；其他 Skill 原样返回

formatOpenAIDisplayName：按 - 分段，每段首字母大写；parax、bdd、html、qa、tdd、ux 用固定写法（ParaX、BDD、HTML、QA、TDD、UX）

condenseOpenAIShortDescription：取第一段，空白合并成一个空格
 ├─ 少于 25 个字符 ─▶ 报错
 ├─ 不超过 64 个字符 ─▶ 原样返回
 └─ 更长 ─▶ 取前 61 个字符：最后一个空格不早于第 25 个字符就在那里截断，否则保留这 61 个字符；末尾加 ...，结果在 25 到 64 个字符之间

generateOpenAIYaml：interface 下写 display_name、short_description、default_prompt（Use $<名字> for this task.）；policy 下写 allow_implicit_invocation: true

rewriteCrossSkillPaths：${PARAX_ROOT}/skills/<名字>/SKILL.md ─▶ <安装目录>/<生成的名字>/SKILL.md
  未配置 install.globalSkillRoot 时保留原文。已配置时只改完整的 SKILL.md 文件名，SKILL.md.tmpl 保留源模板路径。使用时优先取 PARAX_SKILLS_ROOT；未设置或为空时，用 $HOME 下的 globalSkillRoot

claudeRuntimePaths：把 ${PARAX_ROOT} 换成持久运行时目录；Windows 先把 Claude Hook 改成整段带引号的 .cmd 路径，运行时目录用正斜杠

applyPathRewrites：保留外审清单中与 agents/openai.yaml 并列的禁读目录，其余路径按配置顺序逐条替换
 ├─ Claude：没有替换项
 ├─ AGY：运行时改为 ${PARAX_ROOT:-$HOME/.parax/runtimes/agy}，技能目录为 .gemini/config/plugins/parax/skills，项目说明为 AGENTS.md
 └─ Codex：先把 ${PARAX_ROOT} 换成 ${PARAX_ROOT:-$HOME/.parax/runtimes/codex}，再把 .claude/skills 换成 .agents/skills，再把项目说明文件 CLAUDE.md 换成 AGENTS.md。若设置了 PARAX_CODEX_INSTALL_SKILLS_ROOT，最后把 PARAX_SKILLS_ROOT 的默认目录改为该安装目录
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 名字已带 `parax-` | 不重复加前缀 | `externalSkillName` | `test/host-docs.test.ts`：前缀只加一次 |
| 宿主不要求前缀 | 用原名 | `generatedSkillName` | `test/host-docs.test.ts`：按宿主要求决定前缀 |
| Claude 调用改写，名字有长有短 | 匹配完整名字，改成 `/parax:<名字>` | `rewriteClaudeSkillInvocations` | `test/host-docs.test.ts`：短名和长名各自改成完整的 Claude 调用名 |
| Codex 调用改写，两种写法都有 | 都改成 `$parax-<名字>` | `rewriteCodexSkillInvocations` | `test/host-docs.test.ts`：Codex 两种写法都改成美元符号写法 |
| AGY 调用和路径 | 用 `/parax-<名字>`，保留正文里的普通工具词，安装路径在[分块前替换](gen-skill-docs.md#flow) | `skillInvocationPattern`、`applyPathRewrites` | `test/agy-generation.test.ts`、`test/host-docs.test.ts` |
| 名字出现在目录路径中，或调用后紧跟单词字符、斜杠、短横线或点加单词字符 | 不改 | `skillInvocationPattern` | `test/host-docs.test.ts`：安装目录、文件名和更长的名字保持不变 |
| 改 frontmatter 的 name | 只改 frontmatter 的 name 行；没有 frontmatter 或没有 name 就原样返回 | `rewriteSkillFrontmatterName` | `test/host-docs.test.ts`：只改 frontmatter 的 name 行 |
| description 是同一行、字面块（`\|`、`\|-`）、折叠块（`>`、`>-`）、空块，或没有 frontmatter | 按标准 YAML 读取实际说明（字面块保留换行，折叠块单换行折叠为空格）；空块返回空说明，没有 frontmatter 返回两个空字符串 | `extractNameAndDescription` | `test/host-docs.test.ts`：读单行和四种多行块说明；`test/llms-txt-shape.test.ts`：空块按缺说明处理 |
| 整理 frontmatter 时没有开头的头部，或头部未闭合 | 两种模式都原样返回全文 | `transformFrontmatter` 在选择模式前返回 | 比对返回全文；空头部后有分隔线时正文保持不变 |
| 头部已闭合但 YAML 语法有误 | 提取名字和说明时直接抛错；Codex、AGY allowlist 调用同一提取函数，错误传给调用方 | `extractNameAndDescription`、`transformFrontmatter` | 用未闭合的引号触发解析错误；索引如何处理见[技能索引](gen-llms-txt.md#flow) |
| denylist | 跳过 YAML 解析，即使头部语法有误也只删指定字段行，保留剩余头部和正文 | `transformFrontmatter` | `test/host-docs.test.ts`：denylist 删掉列出的字段 |
| allowlist | 输出 name、description 及 keepFields（值可跨多行）；当前 Codex 和 AGY 只留前两项 | 同上 | `test/host-docs.test.ts`：allowlist 按保留字段重写 |
| description 超长，error 或未设置 | 报错 | 同上 | `test/host-docs.test.ts`、`test/host-machinery.test.ts`：正式 Codex 超过 1024 字符报错；未设置 `descriptionLimitBehavior` 时默认报错 |
| description 超长，warn | 警告一次，照常输出 | 同上 | `test/host-docs.test.ts`：超长警告 |
| careful、freeze、unfreeze 的 Codex 版 | 换成三份 Skill 合同规定的 Codex 钩子说明 | `rewriteCodexSafetySkill` | `test/host-docs.test.ts`：渲染三份模板，检查各自的 Codex 说明片段；对照负责合同核对说明内容 |
| 要换的原文找不到或出现两次 | 报错 | `replaceRequired` | `test/host-docs.test.ts`：缺失或重复都报错 |
| 其他 Skill | 原样返回 | `rewriteCodexSafetySkill` | `test/host-docs.test.ts`：其他 Skill 不变 |
| 显示名 | 每段首字母大写，固定词用固定写法 | `formatOpenAIDisplayName` | `test/host-docs.test.ts`：固定词写法 |
| 短说明太短、正常、太长 | 报错、原样、在前 61 个字符里按词截断（没有合适空格就保留 61 个字符）后加 `...` | `condenseOpenAIShortDescription` | `test/host-docs.test.ts`：短说明长度范围 |
| 写 Codex 元数据 | 固定四项内容 | `generateOpenAIYaml` | `test/host-docs.test.ts`：写出调用元数据 |
| 跨 Skill 路径指向 `SKILL.md` | 缺少 `install.globalSkillRoot` 时保留原文；已配置时返回安装路径，使用时优先取 `PARAX_SKILLS_ROOT`，未设置或为空时用 `$HOME` 下的 `globalSkillRoot` | `rewriteCrossSkillPaths` | `test/host-docs.test.ts`：核对 Codex 和 AGY 的安装路径及 Claude 原文 |
| 跨 Skill 路径指向 `SKILL.md.tmpl` | 本步保留源模板路径 | `rewriteCrossSkillPaths` | `test/host-docs.test.ts`：同一输入中的模板路径保留，正式文件路径改写 |
| 外审提示中的仓库禁读目录 | 保留与 `agents/openai.yaml` 并列的 `.claude/skills/` | `CLAUDE_SKILL_INSTALL_PATH` 与检查器共用 | `test/host-docs.test.ts`：两家外部宿主的 codex 与 plan 提示原文和安装路径分别核对 |
| Claude 本机路径 | 使用运行时绝对路径，Windows 的 Hook 使用 `.cmd` 包装器 | `claudeRuntimePaths` | `test/careful-hook.test.ts`、`test/freeze-hook.test.ts`、`test/release-install-setup.test.ts`、`test/release-install-doctor.test.ts` |
| Codex 安装构建指定 `PARAX_CODEX_INSTALL_SKILLS_ROOT` | 用实际安装目录替换默认目录，运行时仍优先用 `PARAX_SKILLS_ROOT` | `applyPathRewrites` | `test/release-install-codex.test.ts` |
| 宿主路径替换 | 按 Flow 中的配置顺序逐项替换 | `applyPathRewrites` | `test/host-docs.test.ts`：按顺序替换路径；Codex 产物里的项目说明文件写作 `AGENTS.md` |

## Dependencies

`scripts/host-config.ts` 的 `HostConfig` 类型和 `setup.ts` 传入的 `PARAX_CODEX_INSTALL_SKILLS_ROOT`。

## Tests

`test/host-docs.test.ts`；另见 `test/host-machinery.test.ts` 的宿主文档改写部分、`test/skill-name-collision.test.ts`。
