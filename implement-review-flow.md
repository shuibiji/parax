# implement + review 流程梳理报告

> 产出日期:2026-06-24 | SF v2.x | 测试基线 313/0 | repo-check 15/15

## 一、implement 流程图

```
Step 0  前置
 ├─ 0.1 定位计划: git branch → plan.ts list <slug> <branch>
 │      detached/0条 → STOP   |  2+条 → AskUserQuestion   |  1条 → 用
 ├─ 0.2 plan.ts validate <plan.md>
 │      exit1=结构坏 BLOCK  | exit2=缺文件 BLOCK | exit0=过
 └─ 0.3 learnings.ts search 载入经验
Step 1  消费输入
 ├─ 1.1 读 plan.md(只读 Wedge/Constraints/Approach/Risks)
 ├─ 1.2 ★开工闸(五道):
 │      ① malformedLines>0 → BLOCK(台账损坏,不可信)
 │      ② reviewState!="clean" → BLOCK(没审过)
 │      ③ hasCleanEngReview!=true → BLOCK(缺 eng-review)
 │      ④ ★陈旧检测: planSubstanceHash ≠ engReviewSubstanceHash → BLOCK(plan 被改过)
 │         (engReviewSubstanceHash 为 null → 跳过,旧记录兼容提示)
 │      ⑤ 都通过 → proceed
 ├─ 1.3 scenarios.md 在场 → BDD 驱动;缺 → 经典 TDD
 └─ 1.4 codegraph 探活;不可用 → 降级 Glob/grep(🟡,不阻断)
Step 2  建
 ├─ 2.1 工作树脏 → STOP;branch 与 plan-id 段不符 → 软警告
 ├─ 2.2 git log --grep "[plan-id]" → 覆盖表 → 全覆盖 STOP/部分 resume/无则新建
 └─ 2.3 ★载编码标准:
       ① 通用底线: 读 coding-standards/references/checklist.md
       ② 领域规则: select-checklists --from-files → 按 plan 声明文件选清单
       ③ 建(TDD);发现设计洞 → 改 plan.md → re-validate → "陈旧 eng-review" Hard STOP
Step 3  出口: 全绿全提交 → 建议 /review(不自动跑)
```

## 二、review 流程图

```
Step 0  前置
 ├─ 0.1 定位计划(同 implement)
 ├─ 0.2 ★闸: git log --grep "[plan-id]" 有无 tag 提交?无 → STOP "先 /implement"
 └─ 0.3 codegraph 探活(降级不阻断)
Step 1  组装: git log --grep "[plan-id]" -p(★本计划提交,非整分支)
        + scenarios + plan边界 + journal 历史发现
Step 1.5 Scope Drift + Plan Completion Audit(NOT DONE → ASK 阻 APPROVE)
Step 1.6 Cross-Review Dedup: 抑制"用户上次 skip 且文件没变"的发现
Step 2  审
 ├─ 2.1 验收(每条 scenario 走查)
 ├─ 2.2 边界(Wedge/Constraints)
 ├─ 2.3 ★清单: select-checklists --plan → 按 diffLines 跑(<50串行/≥50并行)
 │      + baseResolved:false → 全 LOAD + 并行 fail-safe
 │      + ★对抗补漏: baseResolved=false OR diffLines>200 OR 有CRITICAL
 └─ 2.4 Fix-First(AUTO-FIX/ASK-code/ASK-design/SKIP)+ 2.5 证据闸
Step 2.x ★对抗(always-on): diff-scope --plan 测 diffLines
 ├─ Pass1 Claude 子agent(永远跑)
 ├─ Pass2 codex challenge(探活可用才跑)
 └─ Pass3 codex review(★baseResolved=false OR diffLines≥200)→ [P1] → GATE FAIL
Step 3  ★裁决闸: 全框勾 + 0未决 → APPROVE;有未决 ASK → BLOCKED
Step 4  APPROVE → 写 review-<dt>.md + journal log status:clean(★一致性闸:矛盾 clean 拒写)
        BLOCKED → 不写 md,只 log status:issues_found
Step 5  出口: 打印 REVIEW STATUS(★latestCodeReviewClean 递延,矛盾 clean 不当 done)
```

## 三、关键闸门对照表

| 闸门 | 类型 | 机制 | 证据 |
|------|------|------|------|
| malformedLines | 机器硬门 | journal 统计坏行→status JSON | implement 开工闸读书后 BLOCK |
| 矛盾 clean 写侧 | 机器硬门 | logDecision 拒 clean+critical>0 | journal.ts 一致性闸 |
| 矛盾 clean 读侧 | 机器派生 | isCleanReview + latestCodeReviewClean | scanDecisions 纵深防御 |
| 陈旧检测 | 机器指纹+prompt BLOCK | planSubstanceHash vs engReviewSubstanceHash | plan.ts substance-hash → implement 比对 |
| baseResolved | 机器探测+prompt fail-safe | rev-parse + merge-base 双探测 | diff-scope → review 对抗层全 pass |
| plan-id scope | 机器确定性 | git log --grep,非整分支 | diff-scope --plan → select-checklists |
| 裁决闸/anti-shortcut | prompt 自觉 | SKILL.md 文字,无机器强制执行 | review Step3, journal 只验信封 |
| 命门控自学习 | 机器 | checklist-stats → select-checklists GATE_CANDIDATE | 刚修好路径(之前断连) |
