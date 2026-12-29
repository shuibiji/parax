# gen-browser-capability-probe

`scripts/resolvers/gen-browser-capability-probe.ts`

## Purpose

生成 “Browser capability gate” 一节，供 `browse` 的 `BROWSE_CAPABILITY_GATE` 占位、`gen-design-html-policy.ts` 和 `gen-design-review-policy.ts` 使用。Design HTML 在预览的首次浏览器命令前检查；Design Review 在创建审查报告前检查。只有初检明确不可用，才说明重装影响并询问是否准备。获准后将上游已解析的宿主原样传给 `--host`。`browse` 页面示例逐行分次调用，导航成功后再取快照，导航失败则报错并停止。Design Review 依赖浏览器；Design HTML 可以继续已有预览和反馈。

`browse` 在两次查询和首次启动时使用用户指定的 `PARAX_BROWSER_CDP_ENDPOINT` 或 `PARAX_BROWSER_EXECUTABLE_PATH`。用户指定本地可执行文件时，在这些命令和获准执行的 `restart` 子进程中移除继承的 CDP 端点，保留宿主环境原值。端点由用户提供，不探测地址，也不作为 `status` 的参数。设置了端点时，首次页面操作给出实际连接结果。

## Flow

```text
bun "${PARAX_ROOT}/bin/parax-browser.ts" status
 ├─ browse 只查看当前标签页且 running 为 false → 报告本项目没有活动会话，停止
 ├─ 成功，available 为 true → 继续，本次运行不再检查；browse 分次调用，导航成功才取快照，失败报错即停
 ├─ 查询失败或未取得布尔值 → 报告退出码和原诊断，说明可用性尚未核实，走调用方出口
 └─ 成功，available 为 false → 报告 reason，在同一次询问中说明会重装当前宿主集成并准备浏览器依赖，问是否现在准备（推荐）
    ├─ 拒绝 → 走调用方出口
    └─ 同意 → 沿用已解析的宿主，单独执行 parax setup --host <claude|codex|agy> --quiet
       准备失败先报告该命令的退出码和诊断；无论准备成功或失败，另行执行一次 status
        ├─ true → 继续，本次运行不再检查
        ├─ false → 报告本次 reason，走调用方出口
        └─ 查询失败或未取得布尔值 → 报告退出码和原诊断，说明可用性尚未核实，走调用方出口
```

调用方出口：browse 报告 `BLOCKED`，不执行页面命令，不换浏览器；等待授权时保留未执行的准备工作。Design Review 在建报前停下，不创建也不完成运行记录或审查报告；Design HTML 说明未执行自动视口核验，继续原有预览和反馈。其他流程照常进行，不临时改用 Playwright。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 只查看当前标签页 | `running` 为假就报告本项目没有活动会话，不运行 `state`、准备或启动命令 | browse 在首次查询后判断 | 当前标签页说明位于首个命令前 |
| 初检或复查可用 | 继续，不再检查 | 从成功的 `status` 结果取 `available` | 生成文字的可用分支 |
| 任一次查询出错或没有布尔结果 | 保留退出码和诊断，说明可用性尚未核实，走调用方出口 | 不据此启动准备 | 未核实分支及三个调用方的文字 |
| browse 页面示例 | 每行单独调用，导航成功后取快照 | 导航失败报错即停 | 验证命令分次执行和导航前提 |
| 初检不可用 | 报告 `reason`，说明重装和依赖准备，询问一次；拒绝就走调用方出口 | 获准才执行当前宿主的 setup，AGY 用 `parax setup --host agy --quiet` | 准备问句及三家宿主的命令参数 |
| 已执行准备 | 保留准备结果，失败先报退出码和诊断；另查一次可用性，按查询结果处理 | 分别调用 setup 和 `status` | 命令替身分别返回失败和成功，检查参数及退出码 |
| 复查仍不可用 | 报告复查的 `reason`，走调用方出口 | 不再准备或复查 | 复查分支及三个调用方的文字 |

## Dependencies

`bin/parax-browser.ts status`（成功返回 `available` 和 `reason`；守护进程在运行时直接为可用）；`parax setup --host <claude|codex|agy> --quiet`（重装当前宿主集成并准备浏览器依赖）。

## Tests

`test/gen-browser-capability-probe.test.ts` 验证三个入口的查询和准备命令。`test/browser-capability-policy.test.ts` 核对 Claude、Codex 和 AGY 三个宿主中 Browse、Design HTML 与 Design Review 的门禁，`test/browse-skill-contract.test.ts` 执行 browse 产物中的首次查询。
