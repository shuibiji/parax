# gen-upgrade-check

`scripts/resolvers/preamble/gen-upgrade-check.ts`

## Purpose

生成 “Upgrade check” 一节，一级、二级前言都有：根据启动脚本打印的升级行，告诉用户刚升级过，或者按升级 Skill 的流程处理新版本。

## Flow

```text
SESSION_KIND 是 spawned ─▶ 静默跳过
有 JUST_UPGRADED <旧> <新> ─▶ 用用户当前的语言说明 ParaX 已升级到 v<新>，版本号原样，不打断当前任务
有 UPGRADE_AVAILABLE <旧> <新> ─▶ 读 ${PARAX_ROOT}/skills/upgrade/SKILL.md，按其中 “Inline upgrade flow” 处理：
      配置了自动升级就直接升级；否则用提问给出 4 个选项；用户暂不升级就写入暂缓状态
升级提示按内联流程处理完 ─▶ 按它的结果回到当前任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话 | 静默跳过 | `genUpgradeCheck`（`:14`） | `test/gen-upgrade-check.test.ts`：子会话跳过 |
| 刚升级过 | 告诉用户新版本，不打断 | 同上 | `test/gen-upgrade-check.test.ts`：刚升级时告知且不停下 |
| 有新版本 | 读升级 Skill 里供前言调用的 Inline upgrade flow 一节 | 同上 | `test/gen-upgrade-check.test.ts`：指向升级 Skill 的内联流程；升级 Skill 里确有这一节 |
| 处理完 | 按内联流程的结果回到当前任务 | 同上 | `test/gen-upgrade-check.test.ts`：按内联流程的结果处理当前任务的后续步骤 |

## Dependencies

启动脚本打印的 `SESSION_KIND` 和升级行；`skills/upgrade/SKILL.md` 的 “Inline upgrade flow”。

## Tests

`test/gen-upgrade-check.test.ts`；升级检查命令另见 `test/preamble-bash-execution.test.ts`。
