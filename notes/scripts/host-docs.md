# host-docs

`scripts/host-docs.ts`

## Purpose

把模板渲染出来的 Skill 文字改写成各宿主需要的样子：Skill 名字、Skill 调用写法、frontmatter、Codex 版的安全 Skill 说明、Codex 元数据和路径。这些函数只处理传入的文字和配置，返回改写结果，不读写文件；需要警告时打印警告。

谁在用：

- [构建入口](gen-skill-docs.md#flow)：接收改写后的 Skill、分段和元数据内容，负责写入文件。
- [技能索引](gen-llms-txt.md#flow)：读原模板头部的名字和说明。
- `setup.ts`、`bin/parax-doctor.ts`、`bin/parax-platform-detect.ts`：只用取 Skill 名字的两个函数。

## Flow

构建 Codex 版时，`buildExternalSkill` 按源目录名和宿主配置取生成名。下图只列它对本模块的调用：

```text
渲染好的文字
 ─▶ careful、freeze、unfreeze：把 Claude 钩子的说明换成 Codex 钩子的说明（rewriteCodexSafetySkill）
 ─▶ 跨 Skill 路径改成安装后的位置（rewriteCrossSkillPaths）
 ─▶ 按宿主配置逐条替换路径（applyPathRewrites）
 ─▶ 按已知模板目录名把 Skill 调用改成 $parax-<名字>（rewriteCodexSkillInvocations）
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

Skill 调用改写（按已知名字从长到短匹配）
 ├─ Claude：/parax-<名字> ─▶ /parax:<名字>
 └─ Codex：/parax-<名字> 和 /parax:<名字> ─▶ $parax-<名字>
 路径里的目录名保持原样，例如 ~/.codex/skills/parax-plan。调用名后面紧跟小写字母、数字、. _ / - 时也不改，保留 /parax-plan.ts、/parax-planner 这类文件名和更长的名字。
 两宿主共用并需要改写的 Skill 调用写成 /parax-<名字>，裸写的 /plan 这类名字不会被改写；调用名后面要接英文句点 `.` 的，先用反引号把调用名括起来。

rewriteSkillFrontmatterName：只改 frontmatter 里的 name 行；没有 frontmatter 或没有 name 行就原样返回

extractNameAndDescription：从 frontmatter 读 name 和 description。单行值取实际文字并去掉首尾空白；引号内的 # 保留，行尾的 YAML 注释不属于字段值。description 也可以用 |、|-、>、>- 写成多行块，去掉基础缩进，保留块内换行和相对缩进；空块的说明为空。没有 frontmatter 就返回两个空字符串

transformFrontmatter：以独占一行的 --- 结束头部。没有开头的 frontmatter 或头部未闭合时原样返回；两种模式都保留正文
 ├─ denylist（Claude）：只在 frontmatter 内删掉 stripFields 指定的字段行（Claude 删 preamble-tier），其余原样保留
 └─ allowlist（Codex）：重新写 frontmatter
      先写 name 和多行块形式的 description
      再加 extraFields
      再加 conditionalFields 里条件成立的字段
      再加 keepFields 里除 name、description 以外的字段（值可以跨多行）
      再加 renameFields 改名后的字段（值可以跨多行）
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
  只改完整的 SKILL.md 文件名，SKILL.md.tmpl 保留源模板路径。返回的路径在使用时取 PARAX_SKILLS_ROOT；未设置或为空时，用 $HOME 下的 globalSkillRoot，缺这项配置就用 globalRoot 的上一级目录

applyPathRewrites：按宿主配置的顺序逐条做字面替换
 ├─ Claude：没有替换项
 └─ Codex：先把 ${PARAX_ROOT} 换成 ${PARAX_ROOT:-$HOME/.codex/parax}，再把 .claude/skills 换成 .agents/skills，最后把项目说明文件 CLAUDE.md 换成 AGENTS.md
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 名字已带 `parax-` | 不重复加前缀 | `externalSkillName`（`:12`） | `test/host-docs.test.ts`：前缀只加一次 |
| 宿主不要求前缀 | 用原名 | `generatedSkillName`（`:25`） | `test/host-docs.test.ts`：按宿主要求决定前缀 |
| Claude 调用改写，名字有长有短 | 长名字先改，改成 `/parax:<名字>` | `rewriteClaudeSkillInvocations`（`:61`） | `test/host-docs.test.ts`：短名和长名各自改成完整的 Claude 调用名 |
| Codex 调用改写，两种写法都有 | 都改成 `$parax-<名字>` | `rewriteCodexSkillInvocations`（`:74`） | `test/host-docs.test.ts`：Codex 两种写法都改成美元符号写法 |
| 名字出现在目录路径中，或调用后紧跟小写字母、数字或 `. _ / -` | 不改 | 两个改写函数 | `test/host-docs.test.ts`：安装目录、文件名和更长的名字保持不变 |
| 改 frontmatter 的 name | 只改 frontmatter 的 name 行；没有 frontmatter 或没有 name 就原样返回 | `rewriteSkillFrontmatterName`（`:100`） | `test/host-docs.test.ts`：只改 frontmatter 的 name 行 |
| description 是同一行、多行块、空块，或没有 frontmatter | 读取实际说明并保留块内正文换行；空块返回空说明，没有 frontmatter 返回两个空字符串 | `extractNameAndDescription`（`:120`） | `test/host-docs.test.ts`：读单行和四种多行块说明；`test/llms-txt-shape.test.ts`：空块按缺说明处理 |
| 整理 frontmatter 时没有开头的头部，或头部未闭合 | 两种模式都原样返回全文 | `transformFrontmatter` 在选择模式前返回 | 比对返回全文；空头部后有分隔线时正文保持不变 |
| denylist | 只删头部列出的字段，保留同名的正文示例 | `transformFrontmatter`（`:168`） | `test/host-docs.test.ts`：denylist 删掉列出的字段 |
| allowlist，未配置额外、条件或改名字段 | 输出 name、description 及 keepFields；当前 Codex 只留前两项 | 同上 | `test/host-docs.test.ts`：allowlist 只按保留字段重写 |
| allowlist 配了 extraFields、conditionalFields、renameFields | 依次加上；改名字段的值可以跨多行 | 同上 | `test/host-docs.test.ts`：额外、条件和改名字段 |
| description 超长，error 或未设置 | 报错 | 同上 | `test/host-machinery.test.ts`：正式 Codex 超过 1024 字符报错；未指定行为时按实现中的默认值处理 |
| description 超长，warn | 警告一次，照常输出 | 同上 | `test/host-docs.test.ts`：超长警告 |
| careful、freeze、unfreeze 的 Codex 版 | 换成三份 Skill 合同规定的 Codex 钩子说明 | `rewriteCodexSafetySkill`（`:289`） | `test/host-docs.test.ts`：渲染三份模板，检查各自的 Codex 说明片段；对照负责合同核对说明内容 |
| 要换的原文找不到或出现两次 | 报错 | `replaceRequired`（`:267`） | `test/host-docs.test.ts`：缺失或重复都报错 |
| 其他 Skill | 原样返回 | `rewriteCodexSafetySkill` | `test/host-docs.test.ts`：其他 Skill 不变 |
| 显示名 | 每段首字母大写，固定词用固定写法 | `formatOpenAIDisplayName`（`:398`） | `test/host-docs.test.ts`：固定词写法 |
| 短说明太短、正常、太长 | 报错、原样、在前 61 个字符里按词截断（没有合适空格就保留 61 个字符）后加 `...` | `condenseOpenAIShortDescription`（`:412`） | `test/host-docs.test.ts`：短说明长度范围 |
| 写 Codex 元数据 | 固定四项内容 | `generateOpenAIYaml`（`:439`） | `test/host-docs.test.ts`：写出调用元数据 |
| 跨 Skill 路径指向 `SKILL.md` | 返回安装路径；使用时优先取 `PARAX_SKILLS_ROOT`，未设置或为空时用 `$HOME` 下的 `globalSkillRoot`；缺这项配置则用 `globalRoot` 的上一级目录 | `rewriteCrossSkillPaths` | 核对返回文字中的生成名和根目录回退表达式 |
| 跨 Skill 路径指向 `SKILL.md.tmpl` | 本步保留源模板路径 | `rewriteCrossSkillPaths` | `test/host-docs.test.ts`：同一输入中的模板路径保留，正式文件路径改写 |
| 宿主路径替换 | 按 Flow 中的配置顺序逐项替换 | `applyPathRewrites`（`:485`） | `test/host-docs.test.ts`：按顺序替换路径；Codex 产物里的项目说明文件写作 `AGENTS.md` |

## Dependencies

`scripts/host-config.ts` 的 `HostConfig` 类型。

## Tests

`test/host-docs.test.ts`；另见 `test/host-machinery.test.ts` 的宿主文档改写部分、`test/skill-name-collision.test.ts`。
