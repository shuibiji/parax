# gen-upgrade-check

`scripts/resolvers/preamble/gen-upgrade-check.ts`

## Purpose

为一级、二级前言生成 `Upgrade check` 这段 Markdown。交互会话按下图顺序处理实际出现的通知：两行都有时，先告知刚完成的升级，再处理新版本；两行都没有时，直接继续原任务。

## Flow

```text
SESSION_KIND 是 spawned ─▶ 静默跳过
交互会话中两种升级通知都没有 ─▶ 直接继续原任务
有 JUST_UPGRADED <旧> <新> ─▶ 用用户当前的语言说明 ParaX 已升级到 v<新>，版本号原样，不打断当前任务
有 UPGRADE_AVAILABLE <旧> <新> ─▶ 读当前宿主升级 Skill 中的 “Inline upgrade flow” 一节，按该节的步骤处理
升级提示按内联流程处理完 ─▶ 按它的结果回到当前任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话 | 静默跳过 | `genUpgradeCheck` | `test/gen-upgrade-check.test.ts`：子会话跳过 |
| 交互会话无升级通知 | 静默继续原任务 | `genUpgradeCheck` | 核对生成文字：告知用户和进入内联流程都以相应通知出现为条件 |
| 刚升级过 | 告诉用户新版本，不打断 | `genUpgradeCheck` | `test/gen-upgrade-check.test.ts`：刚升级时告知且不停下 |
| 有新版本 | 读升级 Skill 里供前言调用的 Inline upgrade flow 一节 | `genUpgradeCheck` | `test/gen-upgrade-check.test.ts`：指向升级 Skill 的内联流程；升级 Skill 里确有这一节 |
| 两种通知同时出现 | 先告知刚完成的升级，再进入新版本的内联流程 | `genUpgradeCheck` | `test/gen-upgrade-check.test.ts`：`JUST_UPGRADED` 排在 `UPGRADE_AVAILABLE` 前面 |
| 处理完 | 按内联流程的结果回到当前任务 | `genUpgradeCheck` | `test/gen-upgrade-check.test.ts`：按内联流程的结果处理当前任务的后续步骤 |

## Dependencies

前言从[启动脚本的输出](gen-preamble-bash.md#flow)读取 `SESSION_KIND` 和升级通知。生成器用传入的运行时根目录表达式 `runtimeRootVar` 拼出 `${runtimeRootVar}/skills/upgrade/SKILL.md`，最终路径见[宿主文档的路径改写规则](../../host-docs.md#flow)。有新版本时进入[升级流程](../../../upgrade-doc.md#flow)的内联入口，选项见[升级合同的 Inline Choice](../../../upgrade-doc.md#inline-choice)。

## Tests

- `test/gen-upgrade-check.test.ts`：核对跳过条件、两种通知的文字与顺序、传入的运行时路径和返回原任务的指引。
- `test/preamble-assembly.test.ts`：核对本节在三家宿主的一级、二级前言中的位置。
- `test/upgrade-skill-contract.test.ts`：核对 Claude 和 Codex 的 `review` 升级路径，以及三家宿主升级正文的内联章节和选项。
- `test/preamble-bash-execution.test.ts`：执行启动块，核对它输出的升级通知。
- `test/upgrade-check.test.ts`：直接运行检查器，核对升级标记、缓存和通知输出。
