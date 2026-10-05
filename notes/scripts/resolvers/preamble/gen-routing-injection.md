# gen-routing-injection

`scripts/resolvers/preamble/gen-routing-injection.ts`

## Purpose

生成 “Routing Setup” 一节，只在二级前言里：第一次在一台机器上用时，问用户要不要把 Skill 路由规则写进宿主的全局说明文件。写入的规则块来自 `lib/routing-rules.ts`，两个宿主各一份。

- Claude：`${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md`
- Codex：`${CODEX_HOME:-$HOME/.codex}/AGENTS.md`

## Flow

```text
SESSION_KIND 是 spawned 或 headless ─▶ 静默跳过
HAS_ROUTING=error ─▶ 说明说明文件被拒绝解析，报告 ROUTING_STATUS，停止这一步；不把坏的路由段当作没有
HAS_ROUTING=no 且 ROUTING_DECLINED=false
 ─▶ 用提问（用户当前的语言），选项键、文件路径、Skill 名和命令原样：
      A 把路由规则写进全局说明文件（推荐）
          ─▶ bun parax-routing-write.ts --host <宿主>
             写入器加锁追加固定规则块，原子发布，并完整读回；已有规范的规则块返回 changed: false；
             重复、不规范、链接、读不了或格式错的文件不改，直接停
          ─▶ 命令退出 0 且返回一个完整 JSON 才算成功，成功后报告文件路径；失败就报告错误，不说已启用
      B 不用，手动调用 ─▶ parax-config.ts set routing_declined true，并告诉用户怎么改回
HAS_ROUTING=yes 或 ROUTING_DECLINED=true ─▶ 跳过
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话或无人值守 | 跳过 | `genRoutingInjection`（`:19`） | `test/gen-routing-injection.test.ts`：两类会话跳过 |
| 路由检查出错 | 报告并停止这一步 | 同上 | `test/gen-routing-injection.test.ts`：出错时报告并停止 |
| 没有路由且没拒绝过 | 问一次 | 同上 | `test/gen-routing-injection.test.ts`：两个选项及其命令 |
| 选 A | 写入并读回，成功才报告 | `parax-routing-write.ts --host` | `test/routing-write.test.ts`：写入器行为 |
| 选 B | 记下拒绝 | `parax-config.ts set routing_declined true` | `test/gen-routing-injection.test.ts`：拒绝时记下且说明怎么改回 |
| 已有路由或拒绝过 | 跳过 | 同上 | `test/gen-routing-injection.test.ts`：跳过条件 |
| Claude 和 Codex | 文件路径、`--host` 和规则块按宿主 | 同上 | `test/routing-probe.test.ts`、`test/gen-routing-injection.test.ts`：按宿主给路径和命令 |

## Dependencies

启动脚本打印的 `SESSION_KIND`、`HAS_ROUTING`、`ROUTING_STATUS`、`ROUTING_DECLINED`；`lib/routing-rules.ts` 的 `routingBlockForHost`；`bin/parax-routing-write.ts`（不写动作时就是写入）；`bin/parax-config.ts set routing_declined`。

## Tests

`test/gen-routing-injection.test.ts`、`test/routing-probe.test.ts`、`test/routing-write.test.ts`。
