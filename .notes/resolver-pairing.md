# 生成器配对表（P1.1 第一层：配对，不是内容比对）

2026-08-05。参照仓库 `~/.cache/parax-gstack-ref`（v1.60.1.0，此前被系统清缓存删掉，
已从 https://github.com/garrytan/gstack 重新克隆，三处旧引用逐字核对一致）。

**配对方法**：按业务动作，不按文件名/token 名。三步搜 ——
抽输出特征串全库搜 → 搜不到先怀疑自己的特征串 → 再查它服务什么业务、parax 有没有那块业务。

**规模**：parax 31 个占位符 / 43 个生成器文件；gstack 62 个占位符 / 45 个生成器文件。
数量不同不是缺口 —— gstack 有 iOS/design/browser/gbrain/QA 业务，parax 没有。

---

## 一、名字就相同（11）

`BASE_BRANCH_DETECT` `BENEFITS_FROM` `CONFIDENCE_CALIBRATION` `CO_AUTHOR_TRAILER`
`EXIT_PLAN_MODE_GATE` `PLAN_FILE_REVIEW_REPORT` `PREAMBLE` `REVIEW_DASHBOARD`
`TASKS_SECTION_AGGREGATE` `TASKS_SECTION_EMIT` `TEST_FAILURE_TRIAGE`

## 二、名字不同、业务动作相同（10）

| parax | gstack | 判据 |
|---|---|---|
| `ANTI_SHORTCUT` | `ANTI_SHORTCUT_CLAUSE` | 同一条"不许走捷径"条款 |
| `CAPTURE_LEARNINGS` | `LEARNINGS_LOG` | 写经验库 |
| `PRIOR_LEARNINGS` | `LEARNINGS_SEARCH` | 读经验库 |
| `REVIEW_ADVERSARIAL_STEP` | `ADVERSARIAL_STEP` | 对抗性复审 |
| `REVIEW_CROSS_DEDUP` | `CROSS_REVIEW_DEDUP` | 跨评审去重 |
| `REVIEW_PARALLEL_CHECKLISTS` | `REVIEW_ARMY` | 并行派发清单子代理 |
| `REVIEW_SCOPE_DRIFT` | `SCOPE_DRIFT` | 范围漂移检测 |
| `REVIEW_COMPLETION_AUDIT` | `PLAN_COMPLETION_AUDIT_REVIEW` | 评审侧完成度审计 |
| `SHIP_COMPLETION_AUDIT` | `PLAN_COMPLETION_AUDIT_SHIP` | 发布侧完成度审计 |
| `SHIP_PLAN_VERIFICATION` | `PLAN_VERIFICATION_EXEC` | 发布前计划核验 |

## 三、gstack 有、但不是独立生成器（8）

第一轮按 markdown 标题抽特征串得出"零命中"是**错的** —— gstack 把多个生成器塞在
一个大文件里，标题结构与 parax 不同。换业务动作特征串后全部命中：

| parax | gstack 实现位置 |
|---|---|
| `CHECKLIST_SELECTION` | 散在 `scripts/archetypes.ts` 等 11 处 |
| `OUTSIDE_VOICE` | 散在 `scripts/host-config.ts` 等 11 处 |
| `PARAX_REVIEW_LOG` | `scripts/resolvers/preamble/generate-context-recovery.ts` |
| `PLAN_QUESTION_FORMAT` | `scripts/resolvers/gbrain.ts` |
| `PLAN_SECTIONS` | `scripts/gen-skill-docs.ts` 等 3 处 |
| `REVIEW_SUPPRESSIONS` | `scripts/gen-skill-docs.ts` 等 7 处 |
| `SECTION` | `scripts/resolvers/sections.ts` 等 5 处 |
| `SECTION_INDEX` | `scripts/resolvers/index.ts`、`scripts/resolvers/sections.ts` |

## 四、gstack 全库零命中 —— parax 独有业务（2）

- `CODEGRAPH_PROBE` —— gstack 没有 codegraph 这块业务（特征串 `codegraph` 全库零命中）
- `COUNTER_EVIDENCE` —— 特征串 `counter-evidence` / `falsif` / `disconfirm` 全库零命中

**这两个不是缺口。** 与 `.notes/mechanism-alignment.md` 早先的结论一致。

---

## 下一步（P1.1 第二层：逐个比内容）

配对完成 ≠ 内容比对完成。31 个里已按内容比完 3 个
（`preamble-bash` / `ask-user-format` / `test-failure-triage`，见 `.notes/remaining-plan.md`）。
**剩 28 个要逐个读两边原文比对机制含义**，不是比字数、不是比名字。
