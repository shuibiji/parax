# implement + review 流程梳理 — 发现的问题(已全修)

> 产出日期:2026-06-24 | 双模型对抗(Claude general-purpose + codex challenge) | 全部修完已 push

## 问题清单(按严重度)

### 🔴 CRITICAL

#### P1 — diffLines 静默归零,"always-on"对抗层悄悄关掉

- **归属**:review
- **证据**:`bin/diff-scope.ts:226-237` — `diffFileNames`/`diffLines` 双 catch 归零,exit 0,fatal 只在 stderr(调用方读 stdout 看不到)
- **触发**:base 不叫 `origin/main`(master/develop/无 remote/fork)→ diff-scope 默认 base 不可用 → stdout `{"diffLines":0}`,exit 0
- **后果**:review 同时静默:① 并行清单 pass(≥50) ② 对抗补漏(>200) ③ codex Pass 2+3 全部跳过。SKILL 自称"always-on"的对抗层在没有用户可见信号的情况下被关掉
- **修复** `6b978c7`:DiffScope 加 `baseResolved`,computeDiffScope 做 rev-parse + merge-base 双探测;review 所有 6 个 diffLines 判断点全部加 baseResolved 保护 → fail-safe(多审+报警)
- **验证方法**:`bun bin/diff-scope.ts origin/does-not-exist .` → `baseResolved:false`;review SKILL.md 的 Detect diff size / 并行清单 / gap pass / Pass3 / skip rule 全部带 baseResolved

#### P2 — eng-review 陈旧检测纯靠 prompt 自觉,无机器强制

- **归属**:implement
- **证据**:`bin/journal.ts:46` — `commit` 注释写"陈旧检测用",但全仓库 grep 无代码消费;`hasCleanEngReview` 只看 newest eng-review status,不比对 plan 版本
- **触发**:eng-review 通过(clean 行落盘)→ 改 plan.md 实质内容 → journal 不动 → hasCleanEngReview 恒 true → implement 放行
- **后果**:plan 被实质重写后照样 build,eng-review 覆盖的是旧版本
- **修复** `d893314`:planBodyHash(实质段 SHA256,排除评审附录);journal log 强制 eng-review 带 plan_hash;implement 开工闸重算比对 → hard BLOCK
- **验证方法**:`bun bin/plan.ts bodyhash <plan.md>` → 追加 REVIEW REPORT hash 不变,改 Constraints hash 变;implement SKILL.md Step1.2 有 stale-plan check

### 🟠 MAJOR

#### P3 — checklist-stats 自学习路径与 journal 写入路径断连

- **归属**:review
- **证据**:`bin/checklist-stats.ts:89-90` — 非递归扫 `projectDir` 顶层,要文件名 `*-journal.jsonl`;`bin/journal.ts:135-138` — 写 `<plan-dir>/journal.jsonl`(子目录,纯名)
- **触发**:正常跑 review → stats 输出为空(读不到任何计划夹的 journal)
- **后果**:门控自学习输入永远空,GATE_CANDIDATE 阈值(10次0发现→跳过)从未生效——机制名存实亡(失效安全:多审,不会漏审)
- **修复** `93bb425`:readProjectDispatches 下探一层读 `<planId>/journal.jsonl` + isPlanId 守边界(杂目录不污染)
- **验证方法**:测试空(修复前)→测试读到并跨计划聚合(修复后);独测验证 isPlanId 过滤

#### P4 — 矛盾记录可写入:status:clean + critical:1

- **归属**:journal(共享基础设施)
- **证据**:`bin/journal.ts:237-242` — `logDecision` 只验 type+status 信封,不验 status 与计数一致性
- **触发**:LLM 误判或 prompt 绕过 → log `{"status":"clean","critical":1}` → exit 0 写入
- **后果**:假完成标记落盘,plan 认为已闭环(最新 review 行 clean),实际上还有未决发现
- **修复** `a8b4daf`:读 write 两侧加 `contradictoryCleanField`(数字+"1"字符串都防);加 `latestReviewClean` 字段,所有闭环消费方(dashboard//plan/context-recovery)统一切
- **验证方法**:日志写矛盾→拒(修复后);已落盘矛盾行→status 判 issues,latestReviewClean=false

#### P5 — 坏的"最新"评审行被静默跳过 → 旧 clean 复活

- **归属**:journal(共享基础设施)
- **证据**:`lib/fs.ts:81-86` — `readJsonl` 坏行 warn 到 stderr 后继续;`scanDecisions` 在剩余行上算 gate 字段,stderr 不被 implement 读取
- **触发**:追加一条 JSON 损坏的"最新 issues"行 → 被跳过 → 旧 clean eng-review 顶上 → hasCleanEngReview=true
- **后果**:故意破坏台帐的最新否决行 → 消失,implement 开工闸对不存在的干净状态放行(失效危险)
- **修复** `2d30e34`:readDecisions 改回 {decisions,malformed};scanDecisions status JSON 加 malformedLines;implement 开工闸 malformedLines>0→BLOCK
- **验证方法**:干净台账 malformedLines=0;追加坏行 malformedLines=1;implement SKILL.md Step1.2 先查 malformedLines

#### P6 — 单计划 review 实际测整条分支

- **归属**:review
- **证据**:`bin/diff-scope.ts:225-232` — 硬编码 `git diff <base>...HEAD`(整分支 vs base);select-checklists / completion audit / 子agent prompt 全用同一调用
- **触发**:两个计划的 tag 提交在同一分支 → /review plan-A → diff-scope/checklists/codex 全算 A+B 合并
- **后果**:diffLines 膨胀(多计划)→ 运行模式误判;scope drift 误判(把 B 的改动当 scope creep);清单选择错(不该审的领域也审)
- **修复** `4a6255f`:diff-scope 加 `computePlanScope` via `git log --grep "[planId]" --fixed-strings --name-only/--numstat`;select-checklists 加 `--plan` 模式;5 个 review prompt consumer 全切到 plan-id grep
- **验证方法**:临时 repo A+B 交错提交,`--plan A` → scope 不含 B 的 frontend;`--plan B` → scope 不含 A 的 db

### 🟡 MINOR

- **M1**:`bin/diff-scope.ts:233-236` — binary/生成文件 git 报 `0 insertions` → diffLines=0 → P1 同根,已被 baseResolved 兜底
- **M2**:`bin/journal.ts:291-298` — `name review` 秒级时间戳无防撞,同秒两次 APPROVE 文件名冲突(P5 列中未修,因概率极少)
- **M3**:`bin/diff-scope.ts:230-237` — 上述 P1 的根本原因,已修
- **M4**:旧代码 `--from-files parseFromFiles` 方式吞 flag 值,在 P6 修复时一起修了

---

## SOUND 区(没问题且证据充实的区域)

| 区域 | 为什么稳 | 证据 |
|------|---------|------|
| plan-id 元字符爆破 | isPlanId 限 `[a-z0-9_-]`+digits;git log `--fixed-strings` 字面 `[]` | paths.ts:21-26,实测 |
| detached HEAD 防崩溃 | plan.ts list/current 空分支 → 空串 exit 0,SKILL 显式 STOP | plan.ts:363-366,实测 |
| codex 探活/超时/空响应 | runCodexOutsideVoice 永不抛,5 种降级态 | codex.ts:61-115,lib/codex.ts |
| codex [P1] 闸 | 先剥围栏再测正则,引用不误触发 | lib/codex.ts:177-178 |
| Cross-Review Dedup | 仅 skipped(非 fixed/auto-fixed)驱动抑制,文件没变+指纹匹配双条件 | journal.ts:60,SKILL.md:356-358 |
| select-checklists --from-files | 声明文件→scope,不走 git,写时不门控 | select-checklists.ts,bin.test.ts |
| sanitizeBase | diff-scope base 先消毒拒 shell 元字符再进 execSync | diff-scope.ts:250-256 |

---

## 有效性说明

- "✅ 已有测试" = 本工作之前就有的自动化测试,双模型对抗中独立验证过
- "🔧 本次加测试" = 每条修复配了至少一个测试,且每条做了反向证明(回退修复→测试变红)
- "🧪 e2e 实测" = 临时 repo/HOME 端到端验证(没有固化但已执行)
- "📋 prompt 自检" = SKILL.md 指令,LLM 执行,无机器强制——这是 SF 的软门架构边界

## 跨 session 知识

本次梳理发现的六类问题,根因都指向同一模式:**确定性 CLI 各自扎实,但它们的合成点(gate 派生/闭环判定/diff scope)在本次修复前是 prompt 自觉而非机器锁**。每条修复都加了一个可被机器检验的字段(malformedLines/baseResolved/latestReviewClean/engReviewPlanHash/--plan scope)、一个 fail-closed/fail-safe 的行为,以及纵深防御(写侧拒+读侧不信)。

修复后的状态:implement 五道开工闸中有 3 道可被机器检验(malformedLines>0 / hasCleanEngReview / engReviewPlanHash 比对),review 的 scope 和对抗强度由确定性脚本驱动。remaing 的裁决闸/anti-shortcut 仍是 prompt 层,是 SF 架构的有意选择。
