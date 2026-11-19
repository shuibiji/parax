# gen-browser-capability-probe

`scripts/resolvers/gen-browser-capability-probe.ts`

## Purpose

生成 “Browser capability gate” 一节，由 `gen-design-html-policy.ts` 和 `gen-design-review-policy.ts` 嵌入，没有独立占位。创建运行记录或审查报告、执行第一个浏览器动作前查一次可用性。只有初检明确不可用，才说明重装影响并询问是否准备。Design Review 依赖浏览器；Design HTML 可以继续已有预览和反馈。

## Flow

```text
bun "${PARAX_ROOT}/bin/parax-browser.ts" status
 ├─ 成功，available 为 true → 继续，本次运行不再检查
 ├─ 查询失败或未取得布尔值 → 报告退出码和原诊断，说明可用性尚未核实，走调用方出口
 └─ 成功，available 为 false → 报告 reason，在同一次询问中说明会重装当前宿主集成并准备浏览器依赖，问是否现在准备（推荐）
    ├─ 拒绝 → 走调用方出口
    └─ 同意 → 单独执行 parax setup --host <当前宿主> --custom --with browser --quiet
       准备失败先报告该命令的退出码和诊断；无论准备成功或失败，另行执行一次 status
        ├─ true → 继续，本次运行不再检查
        ├─ false → 报告本次 reason，走调用方出口
        └─ 查询失败或未取得布尔值 → 报告退出码和原诊断，说明可用性尚未核实，走调用方出口
```

调用方出口：Design Review 在建报前停下，不创建也不完成运行记录或审查报告；Design HTML 说明未执行自动视口核验，继续原有预览和反馈。其他流程照常进行，不临时改用 Playwright。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 初检或复查可用 | 继续，不再检查 | 从成功的 `status` 结果取 `available` | 生成文字的可用分支 |
| 任一次查询出错或没有布尔结果 | 保留退出码和诊断，说明可用性尚未核实，走调用方出口 | 不据此启动准备 | 未核实分支及两个调用方的文字 |
| 初检不可用 | 报告 `reason`，说明重装和依赖准备，询问一次；拒绝就走调用方出口 | 获准才执行当前宿主的 setup | 准备问句及两个宿主的命令参数 |
| 已执行准备 | 保留准备结果，失败先报退出码和诊断；另查一次可用性，按查询结果处理 | 分别调用 setup 和 `status` | 命令替身分别返回失败和成功，检查参数及退出码 |
| 复查仍不可用 | 报告复查的 `reason`，走调用方出口 | 不再准备或复查 | 复查分支及两个调用方的文字 |

## Dependencies

`bin/parax-browser.ts status`（成功返回 `available` 和 `reason`；守护进程在运行时直接为可用）；`parax setup --host <claude|codex> --custom --with browser --quiet`（重装当前宿主集成并准备浏览器依赖）。

## Tests

`test/gen-browser-capability-probe.test.ts`；接线另见 `test/browser-capability-policy.test.ts`。
