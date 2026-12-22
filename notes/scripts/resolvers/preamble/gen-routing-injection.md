# gen-routing-injection

`scripts/resolvers/preamble/gen-routing-injection.ts`

## Purpose

生成一级、二级前言的 “Routing Setup” 一节，使用[启动脚本](gen-preamble-bash.md#flow)给出的状态。子会话静默跳过；其余会话先报告 stderr 中的路由或偏好读取错误。Claude 和 Codex 仅当 `HAS_ROUTING=no` 且 `ROUTING_DECLINED=false` 时，展示目标路径和完整规则，用用户的语言问一次。用户明确接受后才写入。

AGY 的 `setup` 随插件管理 `${GEMINI_HOME:-$HOME/.gemini}/config/plugins/parax/rules/AGENTS.md`。两级前言都按 `ROUTING_STATUS.global` 检查插件，缺节或缺项就提示用 `parax setup --host agy` 修复，即使项目 `AGENTS.md` 已有路由。若已查明插件缺节且项目读取失败，stderr 同时报告原错、插件路径和修复命令。前言不提议写入，不修改偏好。`parax-routing-write.ts --host agy` 只返回插件路径、`managedBy: "plugin"` 和 `changed: false`，不写插件、项目说明或用户的 `~/.gemini/GEMINI.md`。

Claude 和 Codex 已有 `## Skill routing` 标题行（可带自定义说明）时，保留原文，按该节内完整的宿主调用名核对入口。用 Bun 读取 Markdown，按一、二级标题分节，保留节内子标题文字，排除引用、代码围栏中的示例和链接目标。缺项列入 `missing`，提示用户手动调用，不重复提议或改写。`hostName` 未指定或未识别时使用 Claude。`tier` 为 `1` 时在聊天中提问并等答，为 `2` 时使用[公共提问格式](gen-ask-user-format.md#flow)。展示的路径取自 `ROUTING_STATUS.global.path`，由 `lib/platform/skill-routing-files.ts` 解析。偏好为空时跳过本次提议。

提问时展示的规则块和写进文件的是同一份（`lib/platform/skill-routing-rules.ts` 的 `routingBlockForHost`），三家共用意图表，内容如下：

- 固定标题 `## Skill routing`。
- 总规则：用户的请求符合某个 ParaX Skill 的用途时，按当前宿主已有的调用或加载方式执行这个 Skill，用对应宿主下准确的 ParaX 名称；拿不准是否适用时，也调用它。
- 路由表，Claude 写成 `/parax:<名字>`，Codex 写成 `$parax-<名字>`，AGY 写成 `/parax-<名字>`：

| 用户意图 | Skill |
|---|---|
| 新需求、拆解功能、写可实施的需求规格 | plan |
| 需求方向和范围评审 | plan-review |
| 架构和工程方案评审 | plan-eng-review |
| 设计系统、计划的设计评审 | design-consultation 或 plan-design-review |
| 完整的规划评审流程 | autoplan |
| 为正式 Plan 准备和评审 BDD 行为用例 | plan-case-review |
| 写代码实现 | implement |
| 查看页面、截图或浏览器日志 | browse |
| 测试正在运行的站点或功能 | qa 或 qa-only |
| 代码评审、检查改动 | review |
| 明确要求外部评审 | codex |
| 页面视觉打磨 | design-review |
| 发布、开 PR | ship |
| 保存进度 | context-save |
| 恢复上下文 | context-restore |

## Flow

```text
生成时：识别 claude、codex、agy，未指定或未识别时用 Claude
SESSION_KIND 是 spawned ─▶ 静默跳过
其余会话 ─▶ 报告 stderr 中的路由和偏好读取错误，包括已从另一份文件找到路由的情况
  ├─ AGY → 插件缺节或缺项时提示修复，项目读错时一并报错，保留项目路由；不发写入提议，不改偏好
  ├─ Claude、Codex 已有路由节（排除引用和围栏示例）→ 保留原文，按 missing 列出手动调用名
  ├─ Claude、Codex 仅当 HAS_ROUTING=no 且 ROUTING_DECLINED=false ─▶ 展示 global.path 和完整规则，用用户的语言问一次：一级在聊天中问并等答，二级按公共提问格式问
  │    ├─ 明确接受写入（推荐）─▶ bun parax-routing-write.ts --host <宿主>
  │    │    ├─ 成功 ─▶ 报告返回的 path 和 changed：true 表示这次追加，false 表示已有规则，按 missing 提示手动调用
  │    │    └─ 退出 1 ─▶ 报原错，继续原任务
  │    └─ 选择手动调用 ─▶ parax-config.ts set routing_declined true
  │         ├─ 保存成功 ─▶ 告知可用 set routing_declined false 恢复提议
  │         └─ 保存失败 ─▶ 报原错，本次仍按用户选择继续
  └─ HAS_ROUTING 为 yes 或 error，或 ROUTING_DECLINED 为 true 或空 → 跳过提问和写入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话 | 静默跳过 | `genRoutingInjection` | `test/gen-routing-injection.test.ts`：子会话跳过 |
| 路由或偏好读取出错 | 按 stderr 报原错，偏好为空时跳过提问，保留其他文件提供的有效规则 | 消费[启动检查结果](gen-preamble-bash.md#flow) | `test/routing-probe.test.ts`、`test/skill-routing-files.test.ts`：来源失败与可用结果同时存在 |
| AGY 插件托管 | 插件缺节或缺项提示修复，已知缺节时保留项目读取错误和修复提示；不写用户文件、不改偏好 | `global.routing`、`global.missing`；写命令只报托管状态 | `test/gen-routing-injection.test.ts`、`test/skill-routing-files.test.ts`：两级修复提示与零写入 |
| Claude 或 Codex 已有路由节 | 保留现有规则；检查和写入结果有 `missing` 时列出手动调用名 | 按标题行及完整调用名核对，保留子标题文字，忽略其他章节、围栏示例、引用和链接目标 | `test/skill-routing-files.test.ts`：同前缀入口、缺项与原文保留 |
| Claude 或 Codex 的 `HAS_ROUTING=no` 且 `ROUTING_DECLINED=false` | 展示 `global.path` 和完整规则，一级在聊天中问一次并等答，二级按公共提问格式问一次；其余状态均跳过提问 | `genRoutingInjection` | `test/gen-routing-injection.test.ts`：提问条件、宿主路径和完整规则块 |
| Claude 或 Codex 用户明确接受 | 成功后按 `path` 和 `changed` 说明本次追加或已有规则；退出 1 时报原错，继续原任务 | `parax-routing-write.ts --host` | `test/gen-routing-injection.test.ts`、`test/skill-routing-files.test.ts`：结果说明与实际写入 |
| Claude 或 Codex 用户选择手动调用 | 保存成功才提示恢复方法。失败报原错，保留本次选择，继续原任务 | `parax-config.ts set routing_declined true` | `test/gen-routing-injection.test.ts`：检查失败分支的文字，执行保存与恢复命令并分别读回 |
| 生成时选择宿主 | `agy` 使用插件指引，`codex` 使用 Codex，其余使用 Claude | `genRoutingInjection` 调用 `routingBlockForHost` | `test/gen-routing-injection.test.ts`、`test/preamble-assembly.test.ts`：宿主回退及两级前言中的路由正文 |
| Claude 或 Codex 全局说明文件不存在 | 写入器创建后写入 | `parax-routing-write.ts --host` | `test/skill-routing-files.test.ts`：文件不存在时创建 |
| 规则块内容 | 固定标题、总规则和路由表，展示和写入是同一份 | `routingBlockForHost` | `test/gen-routing-injection.test.ts`：标题、总规则和每一条路由 |

## Dependencies

[公共前言](../gen-preamble.md#flow)传入 `binDir`、`hostName` 和 `tier`，组装后的正文供[宿主文档](../../host-docs.md#flow)改写。本节读取[启动脚本](gen-preamble-bash.md#flow)打印的 `SESSION_KIND`、`HAS_ROUTING`、`ROUTING_STATUS`、`ROUTING_DECLINED`；二级引用[当前宿主的提问格式](gen-ask-user-format.md#flow)。`lib/platform/skill-routing-rules.ts` 提供 `routingBlockForHost`，`lib/platform/skill-routing-files.ts` 负责路径解析和文件写入。写入命令为 `bin/parax-routing-write.ts --host <宿主>`，保存和恢复偏好使用 `bin/parax-config.ts set routing_declined`。

## Tests

免费：`test/gen-routing-injection.test.ts`、`test/preamble-assembly.test.ts`、`test/routing-probe.test.ts`、`test/skill-routing-files.test.ts`、`test/routing-section-checks.test.ts`、`test/touchfiles.test.ts`。

付费（获批后运行）：`test/skill-e2e-auq-invocation.test.ts`、`test/skill-e2e-routing.test.ts`、`test/skill-e2e-codex-real.test.ts`。
