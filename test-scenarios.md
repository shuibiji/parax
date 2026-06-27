# implement + review 测试场景全集

> 产出日期: 2026-06-24 | 自动化测试基线 313/0 | 来源:双模型对抗梳理 + 端到端实测

## 阅读指南

每行场景独立可测,括号内的 emoji 表示:
- ✅ = 已有自动化测试锁住
- 🔧 = 本次修复中加了自动化测试
- 🧪 = 本次端到端实测过(临时 repo/HOME)
- 📋 = prompt 自检(LLM 读 SKILL.md 执行,无机器硬锁)

场景后跟的是**验证方法**(测试文件:行 / CLI 命令 / 还原步骤)。

---

## A. implement 场景集

### A1. 开工闸 — 台账完整性(malformedLines)

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| A1.1 | 干净台账 → malformedLines=0 → proceed | proceed | 🔧 bin.test.ts |
| A1.2 | JSON 语法坏行(缺闭合括号)→ malformedLines=1 → BLOCK | BLOCK | 🔧 bin.test.ts |
| A1.3 | JSON 合法但缺信封字段(无 ts)→ malformedLines=1 → BLOCK | BLOCK | 🔧 bin.test.ts |
| A1.4 | 两类坏行同时存在 → malformedLines=2 → BLOCK | BLOCK | 🔧 bin.test.ts |

### A2. 开工闸 — 评审状态

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| A2.1 | journal 空 → reviewState=none → BLOCK | BLOCK | ✅ bin.test.ts:315 |
| A2.2 | plan-review clean,无 eng-review → hasCleanEngReview=false → BLOCK | BLOCK | ✅ bin.test.ts:325 |
| A2.3 | eng-review clean → hasCleanEngReview=true → proceed | proceed | ✅ bin.test.ts:367 |
| A2.4 | 一道 clean + 一道 issues → reviewed=false | reviewed=false | ✅ bin.test.ts:303 |
| A2.5 | 矛盾 clean(clean+critical:1)写侧被拒,落不到盘 | log exit≠0 | 🔧 bin.test.ts:380 |
| A2.6 | 矛盾 clean 已落盘(绕过写侧)→ reviewState=issues,hasCleanEngReview=false | 读侧降级 | 🔧 bin.test.ts:397 |
| A2.7 | clean+critical:"1"(字符串)→ 被拒(fail-fast,不靠类型) | log exit≠0 | 🔧 bin.test.ts:380 |

### A3. 开工闸 — 陈旧检测(substance_hash)

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| A3.1 | plan 未改 → substance-hash 匹配 → proceed | proceed | 🧪 e2e |
| A3.2 | plan Constraints 被改 → hash 变 → BLOCK(stale) | BLOCK | 🧪 e2e |
| A3.3 | 追加 REVIEW REPORT → hash 不变(stable) | proceed | ✅ plan-validate.test.ts |
| A3.4 | 追加 Decision Audit Trail → hash 不变 | proceed | ✅ plan-validate.test.ts |
| A3.5 | 改 Failure Modes → hash 变 → BLOCK | BLOCK | ✅ plan-validate.test.ts |
| A3.6 | 围栏内代码改(实质)→ hash 变 → BLOCK | BLOCK | ✅ plan-validate.test.ts |
| A3.7 | 围栏内假 `##` 标题不截断真段 | hash 正确 | ✅ plan-validate.test.ts |
| A3.8 | eng-review 不带 substance_hash → 写侧拒 | log exit≠0 | 🔧 bin.test.ts:377 |
| A3.9 | 旧记录 engReviewSubstanceHash=null → skip stale check | 兼容提示 | 📋 implement SKILL.md |

### A4. 分支/计划定位

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| A4.1 | detached HEAD → STOP | STOP | 🧪 plan.ts list 空 |
| A4.2 | 当前分支无 plan → STOP | STOP | 🧪 plan.ts list 空 |
| A4.3 | 1 个 plan → 自动用 | proceed | 📋 impl SKILL.md |
| A4.4 | 2+ 个 plan → AskUserQuestion | Ask | 📋 impl SKILL.md |
| A4.5 | plan-id 含 shell 元字符→ isPlanId 拒,非合法 plan 夹 | 不存在 | 🧪 paths.ts |
| A4.6 | 脏工作树 → STOP | STOP | 📋 impl SKILL.md Step2.1 |
| A4.7 | plan-id branch 段 vs 当前 branch 不匹配 → soft warn | warn | 📋 impl SKILL.md |

### A5. 写时编码标准加载

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| A5.1 | --from-files 碰 auth+db → LOAD security+data-migration | LOAD | ✅ bin.test.ts:161 |
| A5.2 | --from-files 空 → exit≠0 | 用法error | ✅ bin.test.ts:170 |
| A5.3 | 写时 performance GATE_CANDIDATE → 不门控(写时预防) | LOAD | ✅ bin.test.ts:198 |
| A5.4 | --from-files 不吞下一个 mode flag(--plan 值不被当文件) | 正确隔离 | ✅ bin.test.ts |
| A5.5 | selector 不可用 → 读全部 7 个领域清单 | fail-safe | 📋 impl SKILL.md |

---

## B. review 场景集

### B1. 前闸

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| B1.1 | 无 [plan-id] 提交 → STOP | STOP | 📋 review SKILL.md |
| B1.2 | 有提交 → proceed | proceed | 📋 review SKILL.md |
| B1.3 | codegraph 不可用 → degrade 🟡 | degrade | 📋 review SKILL.md |

### B2. scope — base 解析(baseResolved)

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| B2.1 | 不存在的 base → baseResolved:false | 探测false | ✅ bin.test.ts:125 |
| B2.2 | base 存在(HEAD)→ baseResolved:true | true | ✅ bin.test.ts:129 |
| B2.3 | base 存在但与 HEAD 无共同祖先(orphan)→ false | false | ✅ bin.test.ts:139 |
| B2.4 | baseResolved:false → review 全 pass fail-safe | 多审+报警 | 📋 review SKILL.md |

### B3. scope — plan-id 隔离

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| B3.1 | --plan A(碰 auth+db)→ scope 不含 frontend(B 的) | 隔离 | ✅ bin.test.ts:156 |
| B3.2 | --plan B(碰 frontend)→ scope 不含 db(A 的) | 隔离 | ✅ bin.test.ts:156 |
| B3.3 | --plan 非法 id(元字符/普通词)→ 拒 | exit≠0 | ✅ bin.test.ts:163 |
| B3.4 | select-checklists --plan 非法 → 干净 CLI 错误 | 无 stacktrace | ✅ bin.test.ts |
| B3.5 | base 模式(整分支)仍可用 → 不破兼容 | 不破 | ✅ bin.test.ts:100 |

### B4. 清单选择 + 运行

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| B4.1 | scope 未定 → 全 LOAD | 全LOAD | ✅ select-checklists.test.ts |
| B4.2 | scope 只 docs → 只 LOAD always-on | 部分SKIP | ✅ select-checklists.test.ts |
| B4.3 | scope 碰 db → LOAD data-migration | LOAD | ✅ select-checklists.test.ts |
| B4.4 | scope 碰 auth+backend → LOAD security | LOAD | ✅ select-checklists.test.ts |
| B4.5 | GATE_CANDIDATE(10次0发现)→ SKIP(non-insurance) | SKIP | ✅ select-checklists.test.ts |
| B4.6 | security/data-migration 永远 NEVER_GATE | LOAD | ✅ select-checklists.test.ts |
| B4.7 | 旗标 --no-X / --X / --all 优先级顶 | override | ✅ select-checklists.test.ts |

### B5. 裁决闸

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| B5.1 | 0 发现 → APPROVE | APPROVE | 📋 review SKILL.md |
| B5.2 | AUTO-FIX 全修 → APPROVE | APPROVE | 📋 review SKILL.md |
| B5.3 | ASK 未决 → BLOCKED | BLOCKED | 📋 review SKILL.md |
| B5.4 | 矛盾 clean(绕过)→ latestCodeReviewClean=false,不当 done | false | 🔧 bin.test.ts:418 |
| B5.5 | 正常 clean review → latestCodeReviewClean=true | true | 🔧 bin.test.ts:418 |

### B6. 历史记录消费闭环(矛盾 clean / latestCodeReviewClean 传播)

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| B6.1 | review dashboard 用 latestCodeReviewClean 判 DONE | 机器字段 | 📋 gen-review-dashboard.ts |
| B6.2 | /plan Discovery Row1 用 latestCodeReviewClean 判 completed | 机器字段 | 📋 plan SKILL.md.tmpl |
| B6.3 | /plan gate 用 latestCodeReviewClean | 机器字段 | 📋 plan SKILL.md.tmpl |
| B6.4 | context-recovery preamble(tier-2 全 skill)用 latestCodeReviewClean | 传播 | 📋 8 skills |
| B6.5 | 写入侧 journal log 拒矛盾 clean | exit≠0 | 🔧 bin.test.ts:380 |

---

## C. 跨 skill 场景(共享基础设施)

### C1. 命中率自学习路径

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| C1.1 | journal 写入 plan-dir 子夹 → stats 读到 | 读到 | 🔧 bin.test.ts |
| C1.2 | 多计划夹跨聚合(dispatches 累加) | 正确聚合 | 🔧 bin.test.ts |
| C1.3 | 非 plan-id 杂目录不算入命中率 | 过滤 | 🔧 bin.test.ts |

### C2. malformedLines 写/读/消费全链路

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| C2.1 | 写侧 parseJsonlLines 坏行→warnings 数组 | 正确计数 | ✅ contracts.test.ts |
| C2.2 | 读侧 readDecisions 集成两类坏行 | malformed 字段 | 🔧 bin.test.ts |
| C2.3 | 消费侧 implement 开工闸 malformedLines>0→BLOCK | prompt 执行 | 📋 impl SKILL.md |

### C3. latestCodeReviewClean 生产/派生/消费全链路

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| C3.1 | journal scanDecisions 派生 latestCodeReviewClean | 字段无矛盾 | 🔧 bin.test.ts |
| C3.2 | dashboard / /plan / context-recovery 全读它 | 8 skills 一致 | 📋 rebuild 验证 |
| C3.3 | engReviewSubstanceHash 同时派生(陈旧检测用) | bool 字段 | 🔧 bin.test.ts:367 |

### C4. substance-hash 稳定性

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| C4.1 | 同输入同 hash | 确定性 | ✅ plan-validate.test.ts |
| C4.2 | REVIEW REPORT/Decision Audit Trail 附录→不变 | 稳定 | ✅ plan-validate.test.ts |
| C4.3 | 实质段改→变 | 灵敏 | ✅ plan-validate.test.ts |
| C4.4 | 围栏内容改→变 | fence-aware | ✅ plan-validate.test.ts |
| C4.5 | 围栏假标题不截断真段 | 正确 | ✅ plan-validate.test.ts |
| C4.6 | 同秒两次 substance-hash → 同结果 | 确定性 | ✅ plan-validate.test.ts |

### C5. baseResolved 生产/消费全链路

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| C5.1 | 不存在→false,存在→true,orphan→false | 正确 | ✅ bin.test.ts |
| C5.2 | select-checklists: baseResolved=false → 全 LOAD | fail-safe | ✅ select-checklists.test.ts |
| C5.3 | review 所有 diffLines 判断点带 baseResolved(5 处) | 无遗漏 | 📋 rebuild 验证 |

### C6. plan-id scope 确定性

| # | 场景 | 预期 | 状态 |
|---|------|------|------|
| C6.1 | diff-scope --plan 只算本计划文件 | 隔离 | ✅ bin.test.ts |
| C6.2 | select-checklists --plan 三模式优先级 | from-files>plan>base | ✅ bin.test.ts |
| C6.3 | 5 个 review prompt consumer 全切 plan-id | 无 base...HEAD 残留 | 📋 rebuild 验证 |
| C6.4 | isPlanId 拒非法 id(元字符/普通词) | 安全 | ✅ bin.test.ts |
