# gen-plan-mode

`scripts/resolvers/preamble/gen-plan-mode.ts`

## Purpose

`genPlanMode(tier, hostName)` 为两级前言生成 `Plan Mode Safe Operations` 和 `Skill Invocation During Plan Mode`。当前 Skill 要求且用户已授权时，可以调用 ParaX 浏览器和设计命令、运行 `codex exec` 或 `codex review`、写入 `${PARAX_STATE_ROOT:-$HOME/.parax}/`、写 Plan 文件，以及用 `open` 打开生成物。计划模式下可修改的项目文件只有 Plan 文件。

## Flow

```text
用户在计划模式下调用 Skill → 按文档顺序执行
  ├─ 遇到问题 → 满足 Skill 明定的自行决定条件时自行处理，否则按等级和会话类型处理
  │    ├─ 一级交互 → 在聊天中提问，等答
  │    ├─ 一级子会话 → 不在聊天中发问，授权内可取推荐项，需要用户批准的保留待定
  │    └─ 二级 → 沿用公共提问格式
  ├─ STOP → 立即停止，保持计划模式；标有计划模式例外的命令按指示执行
  └─ 完成流程、检查和批准，或用户要求取消、退出 → 按宿主规则离开
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 当前步骤要求已授权的操作 | 依本节所列六类操作执行；仓库内只改 Plan 文件 | 两级共用正文 | 检查操作列表、授权条件和项目写入限制 |
| 一级交互会话 | 在聊天中问并等答；提问结束当前回合 | `genPlanMode(1, hostName)` | 检查聊天和等答说明 |
| 一级子会话 | 不发聊天题；推荐项限于现有授权，需本人批准的选项留待处理 | 同上 | 检查子会话说明 |
| 二级 | 使用[公共提问格式](gen-ask-user-format.md#flow) | `genPlanMode(2, hostName)` | 核对对提问格式的引用 |
| Skill 允许自行决定 | 仅在该步骤写明的条件成立时使用 | 两级共用正文 | 核对决定条件和步骤顺序 |
| STOP 或例外命令 | 遇到 STOP 保持计划模式；有例外标记的命令按指示执行 | 两宿主正文 | 核对停止点及既有标记 |
| Claude 退出 | 全部必要检查和批准已完成，或用户要求取消、退出时，调用 `ExitPlanMode` | 默认宿主 `claude` | 检查调用时机 |
| Codex 退出 | 在同样条件下按 Codex 自身规则退出 | `hostName=codex` | 正文不含 Claude 退出工具名 |

## Tests

`test/gen-plan-mode.test.ts`、`test/preamble-assembly.test.ts`。
