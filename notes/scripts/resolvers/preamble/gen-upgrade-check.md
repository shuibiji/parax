# gen-upgrade-check

`scripts/resolvers/preamble/gen-upgrade-check.ts`

## Purpose

生成 “Upgrade check” 一节，一级、二级前言都有：根据启动脚本打印的升级行，告诉用户刚升级过，或者按升级 Skill 的流程处理新版本。

## Flow

```text
SESSION_KIND 是 spawned 或 headless ─▶ 静默跳过
有 JUST_UPGRADED <旧> <新> ─▶ 用用户当前的语言说明 ParaX 已升级到 v<新>，版本号原样，不打断当前任务
有 UPGRADE_AVAILABLE <旧> <新> ─▶ 读 ${PARAX_ROOT}/skills/upgrade/SKILL.md，按其中 “Inline upgrade flow” 处理：
      配置了自动升级就直接升级；否则用提问给出 4 个选项；用户暂不升级就写入暂缓状态
升级提示处理完 ─▶ 继续当前任务，不停下
```

`skills/upgrade/SKILL.md.tmpl` 的 “Inline upgrade flow” 一节给出 4 个选项：现在升级、以后一直自动升级、暂不、不再询问。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话或无人值守 | 静默跳过 | `genUpgradeCheck`（`:14`） | `test/gen-upgrade-check.test.ts`：两类会话跳过 |
| 刚升级过 | 告诉用户新版本，不打断 | 同上 | `test/gen-upgrade-check.test.ts`：刚升级时告知且不停下 |
| 有新版本 | 读升级 Skill 的内联流程 | 同上 | `test/gen-upgrade-check.test.ts`：指向升级 Skill 的内联流程；升级 Skill 里确有这一节 |
| 处理完 | 继续当前任务 | 同上 | `test/gen-upgrade-check.test.ts`：处理完继续当前任务 |

## Dependencies

启动脚本打印的 `SESSION_KIND` 和升级行；`skills/upgrade/SKILL.md` 的 “Inline upgrade flow”。

## Tests

`test/gen-upgrade-check.test.ts`；升级检查命令另见 `test/preamble-bash-execution.test.ts`。
