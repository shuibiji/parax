# strictest-father

> AI Agent(LLM)最严厉的父亲 —— 一套 PRD 驱动、带门禁、可追溯的 Claude Code skills 流水线。

## 这是什么

一个 Claude Code 插件:把 PRD 驱动的开发流程拆成一组**可验证、有门禁、可追溯**的 skill,用最严格的方式约束 AI Agent 的产出质量。

核心流水线(围绕一份设计文档串联,每个阶段只有上一阶段写了它门禁要读的段落才解锁):

```
plan → autoplan → case-review → implement → review → reflect
规划     评审       用例         实现        代码评审   复盘
```

外加辅助 skill:`codex`(第二意见 / 双声音对抗)、`careful`/`freeze`/`unfreeze`(安全守卫)、`bdd`/`tdd`(规则集)。

**方法论固定**:用例恒为 BDD、实现恒为 TDD,不可配置。

**适用范围(诚实声明)**:SF **主要面向代码工作** —— 完整流水线假定 git 仓库、TDD、基于测试的追溯。**非代码工作(论文/文档/文案)目前仅在规划阶段(plan + autoplan)受支持**;中段(implement/review)是代码形状(TDD、git diff、测试覆盖),尚无非代码分支。不宣称非代码端到端可用。

## 架构

**全 TypeScript 引擎,运行时零 shell。** 业务逻辑写成可测的 TS,而非散落在 skill 提示词里的 bash。

```
skills/<name>/SKILL.md.tmpl   每个 skill 的源模板(15 个)
        ↓ scripts/build-skills.ts(两级占位符 + SC-6 roster↔disk 对账)
skills/<name>/SKILL.md         构建产物(被 Claude Code 加载)

lib/*.ts        共享库:contracts(段落/SC-CN 契约)、store、paths、git、read、
                safety(careful/freeze)、routing(流水线 DAG)
bin/sf-*.ts     命令层:gate / code-detect / coverage / premises / scenario-validate /
                artifact-name / slug / diff-scope / tasks-aggregate / learnings /
                profile-log / timeline-log / routing / hook
                (skill 通过 `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-*.ts` 调用)
docs/PIPELINE-FLOW.md  单一事实来源:每个 skill 的入口/门禁/分支/产物/调用链
```

**门禁与追溯**:每个阶段产出带 `## ` 标题的段落,下一阶段的 `sf-gate` 检查它是否存在。
退出码契约统一:`0` = 通过/继续 · `1` = 门禁未过(打印提示) · `2` = 路径读不了。
覆盖度由脚本核(`sf-coverage` 只数 Traces 行),不靠 LLM 猜。

**双声音对抗(outside voice)**:纯 prose,对标 gstack —— LLM 直接跑 `codex exec` + 用 Agent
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
bun test          # 测试(144 个)
bun run check     # 一条命令的仓库一致性:测试 / 类型 / 构建+SC-6对账 / SKILL.md 同步 / 无死命令
bun scripts/build-skills.ts   # 由 .tmpl 重建 SKILL.md
```

改了任何 `SKILL.md.tmpl` 或 preamble 后必须 `build` 重建,再提交。

## 由来

以 [tailor](../tailor) 的业务逻辑和流程为蓝本、以最佳实践方式干净重建(tailor 是参考实现与行为
规格来源);机制上参考 [gstack](https://github.com/garrytan/gstack)(双声音/codex、门禁编排、
路由注入等)。strictest-father 是全 TypeScript、可测、零运行时 shell 的目标产物。
