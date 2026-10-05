# gen-review-suppressions

`scripts/resolvers/gen-review-suppressions.ts`

## Purpose

`{{REVIEW_SUPPRESSIONS}}`，由 review 和 ship 使用：哪些情况不算评审发现、不要报告。implement 不用它，因为它产出代码，不产出评审发现。

## Flow

```text
不报告：
  无害且有助于阅读的冗余
  “加注释说明为什么选这个阈值或常量”
  断言已经覆盖要测的行为时的“断言可以更严”
  只为和旁边写法一致、行为不变的改动
  输入受限、所有可达路径上都不会出现的边界情况
  “这个测试同时测了好几个守卫”
  无害的空操作（永远不会出现的值的过滤、永远不会触发的守卫）
  差异里已经处理掉的问题（先读完整个差异）
每一条都带条件（无害、已覆盖、不会出现）；具体情况不满足条件时（冗余掩盖了真错误、边界情况其实可达），照常报告，并说明这一处为什么不同
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 属于八类之一且满足条件 | 不报告 | `genReviewSuppressions`（`:14`） | `test/gen-review-suppressions.test.ts`：八类不报告 |
| 不满足条件 | 照常报告并说明不同 | 同上 | `test/gen-review-suppressions.test.ts`：条件不满足时照常报告 |

## Dependencies

无。

## Tests

`test/gen-review-suppressions.test.ts`。
