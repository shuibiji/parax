# gen-design-system-policy

## Purpose

`scripts/resolvers/gen-design-system-policy.ts`：生成设计系统严格读写和完整预览确认规则。

只支持 consultation、consumer、review、html。根系统必须经 system check 读取；missing 是可选缺失，canonical 给完整内容，错误不得当没有。Plan 数据只用共享快照中的 proposedDesign 和 approvedDesignDirection。

## Flow

```text
模式校验 → 非法 → 拒绝
严格读取 → 错误 → 停止；missing／canonical → 继续
consumer → 只读不写
consultation → 合并仍有效内容与确认决定 → 根输出 render 完整预览／Plan 输出完整提案
             → 最终确认 → 根 writer 或 Plan 修订 → 严格比较 → 成功后清理
html → 根已存在 → 不提更新；根缺失 → Create／Skip
review → 导出提案；已有根文件须完整差异 → 完整预览 → 最终确认 → write/check
文字批准不制造图片批准；失败保留已成功步骤，只补未完成的读取
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法模式 | 构建失败 | 抛错 | 空、未知、原型链名字 |
| 根或 Plan 数据 | 严格同版本读取 | system check 和现有 PLAN_SNAPSHOT | 缺失/坏数据规则 |
| consumer | 禁止创建覆盖 | 只返回消费规则 | 不得有写命令 |
| consultation 根输出 | 完整同输入预览与最终批准 | render→确认→write→check；图像与文字模式二选一 | 两种批准变量 |
| consultation Plan 输出 | 只改选中 Plan，不改根系统 | prepare→replace proposal/direction→read→publish→read | 节点顺序 |
| html/review | HTML 仅创建缺失根；Review 可提更新但须批准 | 同一输入完整预览后 write/check | 两模式区分 |

## Dependencies

parax-design.ts system；parax-plan.ts 修订和两种设计节点；已有批准图。

## Tests

test/gen-design-system-policy.test.ts；底层 writer 验证字节与节点，此生成器不执行发布。
