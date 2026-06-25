# strictest-father

> AI Agent(LLM)最严厉的父亲 —— 一套 PRD 驱动、带门禁、可追溯的 Claude Code skills 流水线。

## 这是什么

一个 Claude Code 插件:把 PRD 驱动的开发流程拆成一组**可验证、有门禁、可追溯**的 skill,用最严格的方式约束 AI Agent 的产出质量。

核心流水线(围绕一份设计文档串联,每个阶段只有上一阶段写了它门禁要读的段落才解锁):

```
plan → autoplan → scenarios → implement → review
规划     评审       用例        实现        代码评审
```

外加子评审与辅助 skill:`plan-review`(方向评审)、`eng-review`(技术评审,autoplan 内联调度)、
`codegraph`(代码图谱适配)、`careful`/`freeze`/`unfreeze`(安全守卫)、`bdd`/`tdd`(规则集)、`learn`(学习检索)。

**方法论固定**:用例恒为 BDD、实现恒为 TDD,不可配置。

**适用范围(诚实声明)**:SF **主要面向代码工作** —— 完整流水线假定 git 仓库、TDD、基于测试的追溯。**非代码工作(论文/文档/文案)目前仅在规划阶段(plan + autoplan)受支持**;中段(implement/review)是代码形状(TDD、git diff、测试覆盖),尚无非代码分支。不宣称非代码端到端可用。

## 架构

**全 TypeScript 引擎,运行时零 shell。** 业务逻辑写成可测的 TS,而非散落在 skill 提示词里的 bash。

```
skills/<name>/SKILL.md.tmpl   每个 skill 的源模板
        ↓ scripts/build-skills.ts(占位符注入:RESOLVERS 中央表 + preamble 组装)
skills/<name>/SKILL.md         构建产物(被 Claude Code 加载)

lib/*.ts        共享库:paths(数据布局)、fs(~ 展开)、hooks(careful/freeze)、
                skill-routing(管线顺序)、codex(双声音适配)、timestamp
bin/*.ts        命令层:plan / scenarios / journal / tasks / diff-scope /
                checklist-select / checklist-stats / codegraph / learnings /
                config / slug / codex / careful / freeze
                (skill 通过 `bun ${CLAUDE_PLUGIN_ROOT}/bin/<name>.ts` 调用)
scripts/generators/  占位符的内容来源:顶层一文件一占位符;preamble/ 子目录是
                {{PREAMBLE}} 的分段零件,按 preamble-tier 组装
```

**追溯**:每个阶段产出带 `## ` 标题的段落,下一阶段读它需要的段落消费。退出码契约:
`0` = 通过/继续 · `1` = 调用错误/未就绪 · `2` = 路径读不了。评审状态走判决台账
(`<分支>-reviews.jsonl`,由 `reviews.ts` 读写),需求闭环判据是台账里 clean 的 review 记录。

**软门,无硬拦**:没有脚本 exit 1 拦住下一个 skill —— 门是产物消费式 + 用户批准式
(plan.md 校验过才冻结 · review 写完成记录才算闭环 · 未评审给软提醒不强拦)。

**双声音对抗(outside voice)**:纯 prose —— LLM 直接跑 `codex exec` + 用 Agent
工具开独立子 agent + 自己合并共识(一致=采纳 / 分歧=交用户 / codex 不可用=降级单声音不阻断),
无 TS 包装层。

**守卫**:`careful`(每条 Bash 前拦破坏性命令)与 `freeze`(目录写冻结,fail-closed)注册为 hook,
正交地作用于每次 Bash/Write/Edit。

## 安装

作为 Claude Code 插件安装(marketplace / plugin)。安装后 skill 以 `/strictest-father:<skill>`
命名空间调用;首次运行会询问是否把路由块写入项目 `CLAUDE.md`(写入后可用自然语言触发)。

依赖 [Bun](https://bun.sh)(skill 命令与构建脚本均以 `bun` 运行)。

## 开发

```bash
bun test          # 测试(260 个)
bun run check     # 一条命令的仓库一致性:测试 / 类型 / 构建 / SKILL.md 同步 / 无死命令 / 无孤儿 / 生成器接线
bun scripts/build-skills.ts   # 由 .tmpl 重建 SKILL.md
```

改了任何 `SKILL.md.tmpl` 或 preamble 后必须 `build` 重建,再提交。

## 由来

干净重建的 PRD 驱动流水线。机制上对照 [gstack](https://github.com/garrytan/gstack) 的原文实现
(双声音/codex、评审编排、判决台账、路由注入、preamble 分段组装等),只抄用得上的机制、不照搬
其浏览器/部署形态。strictest-father 是全 TypeScript、可测、零运行时 shell 的目标产物。
