# gen-browser-capability-probe

`scripts/resolvers/gen-browser-capability-probe.ts`

## Purpose

生成 “Browser capability gate” 一节。它没有自己的占位，由 `gen-design-html-policy.ts` 和 `gen-design-review-policy.ts` 嵌进它们的文字里：在创建运行记录或审查、执行第一个浏览器命令之前，先确认浏览器能用。

## Flow

```text
bun ${PARAX_ROOT}/bin/parax-browser.ts status   ← 每次运行只执行一次
读 JSON 的 available
 ├─ true ─▶ 继续，本次运行不再检查
 └─ false ─▶ 不再调用任何浏览器命令，不在 Skill 里安装依赖，不创建也不完成运行记录或审查
            报告 BLOCKED 和返回的 reason，请用户运行 parax setup 打开浏览器自动化，然后停下
浏览器不可用不影响其他不相关的 ParaX 流程，也不能临时改用 Playwright 顶替
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 浏览器可用 | 继续，不重复检查 | `genBrowserCapabilityProbe`（`:11`） | `test/gen-browser-capability-probe.test.ts`：可用时继续且不重复检查 |
| 浏览器不可用 | BLOCKED，报告原因，提示 parax setup，停下 | 同上 | `test/gen-browser-capability-probe.test.ts`：不可用时停下且不顶替 |

## Dependencies

`bin/parax-browser.ts status`（返回 `available` 和 `reason`；守护进程在运行时直接为可用）。

## Tests

`test/gen-browser-capability-probe.test.ts`；接线另见 `test/browser-capability-policy.test.ts`。
