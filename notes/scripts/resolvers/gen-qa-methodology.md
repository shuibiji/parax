# gen-qa-methodology

## Purpose

`scripts/resolvers/gen-qa-methodology.ts`：按模式生成 QA 执行、纠错和 Ship 验证规则。

支持 baseline、repair、ship。生成器不执行测试、不判定 PASS；运行时返回值与实际断言决定 PASS、FAIL、UNVERIFIED、NOT_APPLICABLE。原有运行身份校验由 QA 命令持有，模型不自造 hash。

## Flow

```text
模式非法 → 拒绝
baseline → 冻结目标与权限 → 选 browser/http/command/visual → list／精确恢复或 init
         → record 实际执行或明确未验证／不适用 → report → finalize
repair → 只有已执行 FAIL → Fix now／Defer → 目标文件边界 → RED→最小修复→GREEN→精确重测
       → annotate 实际结果；延期走 TODO；计划错交规划阶段
ship → standalone 或无 CASE → NOT_APPLICABLE
     → 有 CASE → 新建 report-only → 精确只读记录 → finalize → 保留到既有 Ship 账本
finalize → 0 PASS／2 FAIL／3 UNVERIFIED；其他仍 open
错误或不安全 → 不制造成功；UNVERIFIED 的接受仍不改状态
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| baseline | 混合边界各自验证 | argv 命令、目标授权、明确排除 Browser | 执行类型与权限 |
| 恢复 | 只恢复身份相同的准确 open run | 多个需选；不一致新建；finalized 不丢弃 | 严格读与选择 |
| 记录 | 真实断言决定状态 | execute/unverified/not_applicable | 状态规则 |
| repair | UNVERIFIED 不授权改代码 | FAIL 证据、supersede、RED/GREEN、issue-owned commit | 分支断言 |
| 重试 | 仅传输或启动失败允许一次原样重试 | 确定性失败先修；同外部路径两次失败换路或未验证 | 次数边界 |
| ship | 不探索、不改代码和 Git | 只读 CASE 映射；每次新运行 | 无 CASE 与权限 |
| 终态 | 功能/安全/数据 FAIL 阻 Ship；UNVERIFIED 明确决策 | finalize 退出码；只补失败的消费写入 | 真实状态不得改写 |

## Dependencies

parax-qa-run.ts；Browser 运行时；Plan/CASE 与视觉比较；共享 TODO 规则。

## Tests

test/gen-qa-methodology.test.ts；不启动浏览器、远程目标或付费模型。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `Ship QA preserves UNVERIFIED`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
