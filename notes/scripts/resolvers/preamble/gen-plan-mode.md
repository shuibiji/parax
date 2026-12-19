# gen-plan-mode

`scripts/resolvers/preamble/gen-plan-mode.ts`

## Purpose

`genPlanMode(tier, hostName)` 为两级前言生成 `Plan Mode Safe Operations` 和 `Skill Invocation During Plan Mode`。只有当前 Skill 要求且用户已授权时，才可执行下列操作。三家宿主都可运行 `parax-browser.ts`、`parax-design.ts` 和 `parax-agent.ts`，也可按 Skill 指引查看或打开生成物；Claude 和 AGY 可运行 `parax-codex.ts` 或 `codex review`。可写 ParaX 状态目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/`、宿主计划文件和 Skill 指定的仓外临时文件。AGY 保留插件规则和用户说明原文。Claude 与 Codex 的全局路由说明文件只由[路由设置](gen-routing-injection.md#flow)在用户明确同意后更新。其余位置一律禁写。正式 ParaX Plan 存在 `parax.db`，用 `parax-plan://<slug>/<plan_key>` 引用，工作稿和附件另存；计划模式下不改项目仓库文件。

## Flow

```text
Plan Mode Safe Operations：当前 Skill 要求且用户已授权
  三家宿主均可运行 parax-browser.ts、parax-design.ts、parax-agent.ts，按 Skill 指引查看或打开生成物
  Claude 和 AGY 可运行 parax-codex.ts 或 codex review
  可写状态目录、宿主计划文件、Skill 指定的仓外临时文件
  Claude、Codex 用户明确同意 → Routing Setup 可更新全局路由说明；AGY 不改插件和全局说明
  其余位置禁写。正式 ParaX Plan 存在 parax.db，用 parax-plan://<slug>/<plan_key> 引用，工作稿和附件另存，不改项目仓库文件
Skill Invocation During Plan Mode：用户调用 Skill → 按文档顺序执行
  ├─ Skill 明确允许自行决定且条件成立 → 按该步骤处理
  ├─ 其余问题按等级处理；实际向用户提问即结束当前回合
  │    ├─ 一级交互会话 → 在聊天中提问，等用户回复
  │    ├─ 一级子会话 → 不发聊天题，授权内可选推荐项，需要用户批准的决定留待处理
  │    └─ 二级 → 遵循公共提问格式
  ├─ 遇到 STOP → 立即停止，保持计划模式
  ├─ 遇到带计划模式例外标记的命令 → 按指示执行
  └─ 完成 Skill 要求的退出前步骤和检查并取得所需批准，或用户要求取消 Skill、离开计划模式
       ├─ hostName 为 codex 或 agy → 按宿主自身规则退出
       └─ 其他或未传宿主 → 调用 Claude 的 ExitPlanMode
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 当前步骤要求且用户已授权 | 按宿主选用上图命令，按 Skill 指引查看或打开生成物 | 三家均可浏览、设计和使用 `parax-agent.ts`，Claude、AGY 可用 `parax-codex.ts` 或 `codex review` | 核对三份命令清单 |
| 写入 | 可写状态目录、宿主计划文件和 Skill 指定的仓外临时文件；Claude、Codex 获用户明确同意后可由 Routing Setup 更新全局说明，AGY 不改插件和全局说明 | 仅限所列位置，项目仓库文件保持原样 | 核对写入范围、同意条件和正式 Plan 的位置 |
| Skill 允许自行决定 | 按文档顺序执行，满足该步骤的条件时自行处理 | 两级共用调用规则 | 核对步骤顺序、自行决定条件和提问结束回合的说明 |
| 一级交互会话 | 在聊天中问并等答；提问结束当前回合 | `genPlanMode(1, hostName)` | 核对提问和等答说明 |
| 一级子会话 | 不在聊天中问；推荐项限于已有授权，需要用户批准的决定留待处理 | 同上 | 核对授权和审批边界 |
| 二级 | 遵循公共提问格式；向用户提问即结束当前回合 | `genPlanMode(2, hostName)` | 核对提问格式的引用 |
| STOP | 立即停下，保持计划模式 | 三家宿主共用正文 | 核对停止点 |
| 带例外标记的命令 | 按指示执行 | 三家宿主共用正文 | 核对[标记原文和执行说明](../../../../scripts/resolvers/preamble/gen-plan-mode.ts#L34) |
| Claude 退出 | 完成 Skill 要求的退出前步骤和检查并取得所需批准，或用户要求取消 Skill、离开计划模式时，调用 `ExitPlanMode` | 使用默认 Claude 分支 | 核对触发条件和工具名 |
| Codex、AGY 退出 | 在相同条件下按宿主自身规则退出 | `hostName=codex` 或 `hostName=agy` | 核对触发条件及宿主规则，正文不含 Claude 退出工具名 |

## Dependencies

[公共前言](../gen-preamble.md#flow)传入前言等级和宿主。二级前言的提问规则见[公共提问格式](gen-ask-user-format.md#flow)。

## Tests

- `test/gen-plan-mode.test.ts`：检查安全操作、两级提问和三家宿主的停止与退出条件。
- `test/preamble-assembly.test.ts`：检查两级前言的章节顺序和宿主传递。
- `test/touchfiles.test.ts`：检查单改生成器时选中的六个付费套件，选测本身不运行这些套件。
