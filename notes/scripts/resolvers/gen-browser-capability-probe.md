# gen-browser-capability-probe

`scripts/resolvers/gen-browser-capability-probe.ts`

## Purpose

生成浏览器可用性检查一节（固定标题 “Browser capability gate”）。它没有自己的占位，由 `gen-design-html-policy.ts` 和 `gen-design-review-policy.ts` 嵌进它们的文字里：在创建运行记录或审查报告、执行第一个浏览器命令之前，先确认浏览器能用；不能用时征得同意后用现有安装命令准备一次，准备不成或用户拒绝时，Design Review 停下，Design HTML 跳过自动视口核验、继续预览和反馈。

## Flow

```text
bun ${PARAX_ROOT}/bin/parax-browser.ts status   ← 入口检查一次；用户同意准备后再复查一次；可用后不重复检查
读 JSON 的 available
 ├─ true ─▶ 继续，本次运行不再检查
 └─ false ─▶ 报告返回的 reason，问用户是否现在准备浏览器自动化（推荐准备）
            ├─ 同意 ─▶ 运行现有安装命令 parax setup --host <当前宿主> --custom --with browser --quiet（会重装当前宿主的集成并准备浏览器依赖），再查一次 status
            │         ├─ true ─▶ 继续，本次运行不再检查
            │         └─ 仍 false ─▶ Design Review 报告原因并停下，不创建也不完成运行记录或审查报告；Design HTML 说明未执行自动视口核验，继续预览和反馈循环
            └─ 拒绝 ─▶ 同上：Design Review 停下；Design HTML 跳过自动视口核验继续
浏览器不可用不影响其他不相关的 ParaX 流程，也不能临时改用 Playwright 顶替
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 浏览器可用 | 继续，不重复检查 | `genBrowserCapabilityProbe`（`:11`） | `test/gen-browser-capability-probe.test.ts`：可用时继续且不重复检查 |
| 浏览器不可用，用户同意准备 | 运行现有 parax setup --host <当前宿主> --custom --with browser --quiet，再查一次 status；可用就继续 | 同上 | `test/gen-browser-capability-probe.test.ts`：同意后准备并复查 |
| 准备后仍不可用，或用户拒绝 | Design Review 报告原因并停下，不建运行记录或审查报告；Design HTML 说明未做自动视口核验，继续预览和反馈 | 同上 | `test/gen-browser-capability-probe.test.ts`：两种调用方的出口，不顶替 |

## Dependencies

`bin/parax-browser.ts status`（返回 `available` 和 `reason`；守护进程在运行时直接为可用）；`parax setup --host <claude|codex> --custom --with browser --quiet`（现有安装命令，重装当前宿主的集成并准备浏览器依赖）。

## Tests

`test/gen-browser-capability-probe.test.ts`；接线另见 `test/browser-capability-policy.test.ts`。
