# gen-design-runtime

## Purpose

`scripts/resolvers/gen-design-runtime.ts`：生成设计图片、Board 反馈、批准和独立意见流程。

五个导出分别负责组合、后端与检查、Board 循环、独立意见、交互原则。组合模式只允许 consultation/shotgun；Taste 写入只属于 Shotgun，Consultation 和 PDR 的视觉流程不写 Taste。图片后端固定 Codex imagegen，认证边界不变。

## Flow

```text
组合 → 校验模式 → setup＋loop
setup → Claude 用 imagegen 命令／Codex 用自身 imagegen → 顺序生成并看图
      → text-only 跳过；不可用 → Shotgun 停止／Consultation 文本确认／PDR 文本评审
      → 失败 → Shotgun 经批准可删失败项且保留标签；其他必须 A/B/C 全完成
loop → 实际保留图片列表 → Board 发布 → 等用户 → 严格 feedback
     → 明确拒绝 → Shotgun 确认后写 rejected Taste；其他不写 → 继续当前反馈
     → regenerate → 保留请求再删当前 pending → 原路径重生／检查 → 同 Board reload
     → null 且无直接决定 → 继续等；最终决定 → 总结并确认 → approval write/read
     → Shotgun 记录已批准图片的 Taste；Consultation／PDR 不写 Taste
     → 失败只补未完成步骤
voices → Codex → 空；Claude → Design Review 必做源码检查／其他需用户同意
       → 并行两路、等待终态、展示实际综合 → 单个审计行；拒绝不写
UX → 固定行为规则，不调用模型
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 后端与输入 | 确认 brief、原标签、准确路径 | 顺序生成；Revisit 用确认过的旧列表 | 两宿主和三个调用方 |
| 失败图片 | 不让旧文件冒充本次成功 | Shotgun 才可经用户删失败项；其他完整 A/B/C | 差异规则 |
| 检查不可用 | 明确跳过，不宣称质量 | pass true 携 skipped issues | 边界文字 |
| Board 失败与反馈 | 启动不了才转实际图片聊天；坏反馈停止 | 准确 BOARD_ID、目录、标签；null 等待 | 读命令和条件 |
| 再生成 | 只消费当前请求，保留原标签与来源 | 同 URL reload，未确认不重放 | 复用与错误规则 |
| 批准与 Taste | 选择总结不是批准；读取旧批准不新记 Taste | 三个语义字段→五字段读回；只有 Shotgun 写已确认的批准或拒绝 Taste | Shotgun 保留写入；Consultation／PDR 不生成 Taste 写命令 |
| 独立意见 | 不代替浏览器或七遍检查；缺声不造共识 | 宿主和调用方分支；同一轮并发并等完 | 直接生成各分支 |
| 成功后的失败 | 不撤销图片或批准，不重复写 | 保留成功并只补 reader；完整报告失败位置 | 重试边界 |

## Dependencies

parax-design.ts 的 imagegen、compare、board、feedback、approval、taste；parax-review-log.ts；既有 Codex 和 Agent。

## Tests

test/gen-design-runtime.test.ts；分别检查 Shotgun 的批准与明确拒绝会生成 Taste 写入，Consultation／PDR 的同类视觉决定不生成 Taste 写入。实际图片与并发模型不在免费测试内；付费单点场景需另行批准。
