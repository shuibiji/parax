# gen-design-review-policy

## Purpose

`scripts/resolvers/gen-design-review-policy.ts`：生成真实运行页面的设计审计规则。

无参数。运行页面必需，Plan 与原型不是前置要求，只读取用户实际选用的参考。Full、Quick、Deep、Diff-aware、Regression 的深度不会授权凭证、破坏操作或修改源码。

## Flow

```text
选择真实 URL／特性分支 diff 范围 → 明确模式 → 读取选定参考
创建本次报告 → Regression 先读旧 baseline → 浏览器四宽度和真实交互
受阻 → 同一会话 handoff → 用户确认 → resume 成功才继续
发现 → 即时写唯一 ID 与实际截图 → 阶段正文／baseline 分数与文件
修复授权 → 干净目标、逐项证据和修复；report-only → 不改源码
最终实际复查 → final 分数 → finalize → read → 报告准确路径和结果
坏元数据／报告／截图或仍受阻 → 停在实际错误，不换日期或伪造证据
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五种模式 | 覆盖范围不同，安全边界相同 | Full 5–8、Quick 首页加两页、Deep 10–15、Diff-aware、Regression | 五分支和权限 |
| 参考 | Plan、approval、finalized 各按其真实含义 | 严格读；原型源码不等于批准图 | 读取命令 |
| 登录受阻 | 不复制凭证或导出存储 | handoff、等待确认、resume；仍受阻继续等 | 认证边界 |
| 报告写入 | 先建报告，发现边查边写 | report-create/finding/section；实际截图且不覆盖引用 | 命令顺序和截图规则 |
| 评分与回归 | 保留 baseline 再写 final | baseline-read/write、report-scores | 时序断言 |
| 授权修复与结束 | report-only 不写源码；不凭编辑宣称修好 | 最终审计、finalize/read；只更新已有 TODO | 边界与终态 |

## Dependencies

gen-browser-capability-probe.ts；parax-design.ts audit；parax-browser.ts；共享设计系统 writer。

## Tests

test/gen-design-review-policy.test.ts。真实浏览器和模型执行不在免费文本断言内。
