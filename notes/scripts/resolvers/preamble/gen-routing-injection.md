# gen-routing-injection

`scripts/resolvers/preamble/gen-routing-injection.ts`

## Purpose

生成一级、二级前言的 “Routing Setup” 一节。[启动脚本](gen-preamble-bash.md#flow)检查当前宿主的全局和项目说明文件，并读取用户偏好。子会话静默跳过；其余会话报告路由读取错误，只在没有规则且用户未拒绝时展示目标路径和完整规则，按当前宿主的提问规则问一次。用户明确接受后才写入。

展示路径直接取启动结果 `ROUTING_STATUS` 的 `global.path`。探测和写入共用同一个路径解析函数，全局说明文件缺席时由写入器创建。一级在聊天中问一次并等答，二级使用[公共提问格式](gen-ask-user-format.md#flow)。偏好为空时跳过本次提议。

提问时展示的规则块和写进文件的是同一份（`lib/routing-rules.ts` 的 `routingBlockForHost`），两个宿主各一份，内容如下：

- 固定标题 `## Skill routing`。
- 总规则：用户的请求符合某个 ParaX Skill 的用途时，按当前宿主已有的调用或加载方式执行这个 Skill，用对应宿主下准确的 ParaX 名称；拿不准是否适用时，也调用它。
- 路由表，Claude 写成 `/parax:<名字>`，Codex 写成 `$parax-<名字>`：

| 用户意图 | Skill |
|---|---|
| 新需求、拆解功能、写可实施的需求规格 | plan |
| 需求方向和范围评审 | plan-review |
| 架构和工程方案评审 | plan-eng-review |
| 设计系统、计划的设计评审 | design-consultation 或 plan-design-review |
| 完整的规划评审流程 | autoplan |
| 为正式 Plan 准备和评审 BDD 行为用例 | plan-case-review |
| 写代码实现 | implement |
| 查看页面、截图或浏览器日志 | Claude 用 `/parax:browse`，Codex 用 `$parax-browse` |
| 测试正在运行的站点或功能 | qa 或 qa-only |
| 代码评审、检查改动 | review |
| 页面视觉打磨 | design-review |
| 发布、开 PR | ship |
| 保存进度 | context-save |
| 恢复上下文 | context-restore |

## Flow

```text
SESSION_KIND 是 spawned ─▶ 静默跳过
其余会话 ─▶ 报告 stderr 中的路由和偏好读取错误，包括已从另一份文件找到路由的情况
  ├─ 仅当 HAS_ROUTING=no 且 ROUTING_DECLINED=false ─▶ 展示 global.path 和完整规则，用用户的语言问一次：一级在聊天中问并等答，二级按公共提问格式问
  │    ├─ 明确接受写入（推荐）─▶ bun parax-routing-write.ts --host <宿主>
  │    │    ├─ 成功 ─▶ 报告返回的 path 和 changed：true 表示这次追加，false 表示已有规则
  │    │    └─ 退出 1 ─▶ 报原错，继续原任务
  │    └─ 选择手动调用 ─▶ parax-config.ts set routing_declined true
  │         ├─ 保存成功 ─▶ 告知可用 set routing_declined false 恢复提议
  │         └─ 保存失败 ─▶ 报原错，本次仍按用户选择继续
  └─ 偏好为空或其他状态 ─▶ 跳过提问和写入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话 | 静默跳过 | `genRoutingInjection` | `test/gen-routing-injection.test.ts`：子会话跳过 |
| 路由或偏好读取出错 | 按 stderr 报原错，偏好为空时跳过提问，保留其他文件提供的有效规则 | 消费[启动检查结果](gen-preamble-bash.md#flow) | `test/routing-probe.test.ts`、`test/routing-write.test.ts`：来源失败与可用结果同时存在 |
| `HAS_ROUTING=no` 且 `ROUTING_DECLINED=false` | 展示 `global.path` 和完整规则，一级在聊天中问一次并等答，二级按公共提问格式问一次；其余状态均跳过提问 | `genRoutingInjection` | `test/gen-routing-injection.test.ts`：提问条件、宿主路径和完整规则块 |
| 用户明确接受 | 成功后按 `path` 和 `changed` 说明本次追加或已有规则；退出 1 时报原错，继续原任务 | `parax-routing-write.ts --host` | `test/gen-routing-injection.test.ts`、`test/routing-write.test.ts`：结果说明与实际写入 |
| 用户选择手动调用 | 保存成功才提示恢复方法。失败报原错，保留本次选择，继续原任务 | `parax-config.ts set routing_declined true` | `test/gen-routing-injection.test.ts`：检查失败分支的文字，执行保存与恢复命令并分别读回 |
| Claude 和 Codex | 文件路径、`--host` 和规则块按宿主 | 同上 | `test/routing-probe.test.ts`、`test/gen-routing-injection.test.ts`：按宿主给路径和命令 |
| 宿主目录覆盖值 | 先去掉首尾空白，空值用默认目录；用解析后的绝对目录拼接文件名，相对路径报错 | `routingInstructionPath` | `test/routing-write.test.ts`：两个宿主的自定义目录、默认目录和普通目录末尾带斜杠的写法 |
| 全局说明文件不存在 | 写入器创建后写入 | `parax-routing-write.ts --host` | `test/routing-write.test.ts`：文件不存在时创建 |
| 规则块内容 | 固定标题、总规则和路由表，展示和写入是同一份 | `routingBlockForHost` | `test/gen-routing-injection.test.ts`：标题、总规则和每一条路由 |

## Dependencies

[启动脚本](gen-preamble-bash.md#flow)打印的 `SESSION_KIND`、`HAS_ROUTING`、`ROUTING_STATUS`、`ROUTING_DECLINED`；[当前宿主的提问格式](gen-ask-user-format.md#flow)；`lib/routing-rules.ts` 的 `routingBlockForHost`；`bin/parax-routing-write.ts`（省略子命令时执行写入）；`bin/parax-config.ts set routing_declined`。

## Tests

`test/gen-routing-injection.test.ts`、`test/routing-probe.test.ts`、`test/routing-write.test.ts`。
