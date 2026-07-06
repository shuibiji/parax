# parax 项目总规划(ROADMAP)

> **这是什么:** parax 的活规划文档，汇总所有已完成、待执行、后续要做的事。
> 状态标记:✅已做 / 🔴待做 / 🟡进行中 / 💤后续 / ❓待定。最后更新:2026-07-06。

## 1. 项目现状与定位
- **是什么:** PRD 驱动、可追溯的 Claude Code 技能插件。目标:让 AI 做需求不偷工、可追溯。
- **两条基因:** 机制层(借鉴 gstack) + 流程层(parax 自选)。
- ⚠️ **定位溯源(悬而未决):** "固定管线"写在 CLAUDE.md 第一句，但溯源发现很可能是**早期 AI 会话推理提出、非用户原始需求**。最终形态待用户拍板；此前所有"调整"都是试探。
- **现状:半管线半工具箱(中间态，不自洽)。** 软门批已把 implement/review/plan-case 往"不强制"松了一半，但 review 还有"关需求"、implement 还有 arch-review 硬门。

## 2. 产品形态定调:plan 驱动的可选管线
| 用户 | 走什么 | 拦不拦 |
|---|---|---|
| **不写 plan** | 工具箱:implement 直接干、review 审 diff | 不拦、不关需求(≈gstack) |
| **写了 plan** | 管线:plan→评审→plan-case→implement→review | arch-review 硬门 |

**plan = 开关。** 三个根决定(用户方向):①arch-review 硬门**保留** ②review **去关需求** ③大方向=可选管线。

## 3. 已完成的改动(历史存档)
- ✅ plan-mode 五件套 + REVIEW REPORT→PARAX REVIEW REPORT rename
- ✅ context-health / first-run-guidance 全链审计(codex AGREE)
- ✅ explain_level 引导 + update_check 出口(`1ca1737` 已推送)
- ✅ pipeline-routing 修正 + 软门双模式 + 技能改名(case→plan-case, arch-review→plan-arch-review)(`edd0e06` 已推送)
- 🟡 README 重建(未提交；**待删"待决问题"节**——门面不塞讨论)

## 4. 待执行的改造(当前重点，已过 codex 第1轮 DISPUTE，3点更正已并入)
### P0 形态收敛
- 🔴 **review 去掉"关需求"** → 纯代码评审。**⚠️改动范围不止2文件**:先全量 `grep -rniE "clos(e|ure)|requirement"` 归类(已核实命中 review/implement 模板、gen-review-dashboard.ts、gen-parax-review-log.ts、plan 模板、gen-plan-sections.ts)，逐一分"闭环(改)/无关(留)"。
### P1 评审查漏补缺(从 gstack 提炼)
- 🔴 **arch-review 补"计划×代码对撞"结构化5条**(对标 gstack Feasibility & Conflicts):目标存在/冲突/重复/依赖/签名，**用 codegraph 实现**。⚠️不是从零:已有零散雏形(SKILL.md.tmpl:110-175)，缺"**结构化清单+防假阳性硬gate**"，复用雏形别重造。
- 🔴 **arch-review 补"防假阳性 gate"**(报错前先验证，已核实缺)。
- 🟡 **plan-review 补"现有代码复用映射"结构化步骤**。已有 CODEGRAPH_PROBE(:53)，缺"结构化映射表"。
### P2 可选(later)
- 💤 测试维度细化(Framework Detection/E2E矩阵/回归规则)。
### 明确不做(合理省略)
- CEO 扩张类(4Modes/DreamState/10x/PlatonicIdeal/Temporal)——与定位冲突。
- ❓ **Landscape Check** — codex 提醒:与 ④Alternatives 互补，从"不做"降为"P2 可选/存疑"。
- Worktree 并行——用不上。

## 5. 现有优势保护红线 ⚠️(改造中不得倒退)
| 优势 | 保护 |
|---|---|
| codegraph(比grep强) | 对撞检查用它实现，增强非替换 |
| ⑤一致⑥措辞⑦完整(文档维度，gstack无) | plan-review 保留 |
| 台账机制 + arch-review 写入契约(type/status/plan_sha) | **codex补:P0改review会动台账，不列红线会连带改坏决定1硬门** |
| premise gate(plan-review Step1，parax特有) | **codex补:改plan-review时勿稀释** |
| outside-voice 对抗(注入5技能，比gstack广) | 保留 |
| What already exists 输出(arch-review已有) | 保留 |

## 6. 技能 roadmap
### 现有 17 技能
- 管线主干(tier2,9): plan/autoplan/plan-review/plan-arch-review/plan-case/implement/review/codegraph/plan-tune
- 查询(tier1): learn
- 守卫/规则集(无tier): careful/freeze/unfreeze/bdd/tdd/checklists/codex
- **6个 parax 独有(非伪需求，保留):** implement(gstack无此技能,它spawn agent写码)/plan-case/codegraph/bdd/tdd/checklists。
### 后续新增(💤 本次不做)
- **investigate**(调试根因,4阶段)⭐高 · **context-save/restore**(上下文)⭐高 · **health**(质量仪表盘)中。
### 现有深化(💤)
- plan 参考 gstack spec 五阶段/office-hours 六问，评估是否深化需求 discovery。

## 7. gstack 全景对照(参考)
gstack 共 55 技能。parax 相关:需求规划(office-hours/spec/autoplan/4评审→parax砍到2)、写代码(gstack无独立技能，spawn agent；parax有implement)、调试(investigate→parax缺)、上下文(context-save/restore→parax缺)、评审(review✓/health💤)。CEO扩张类该省，Feasibility&Conflicts该补。

## 8. 执行节奏与验证
- 每项:取证→方案→codex对抗→共识→改→再对抗→**给用户过目**→提交。不提交前给看。
- 门禁:build+check+typecheck+lint 全绿。运行期行为(评审对撞/门软硬)需新会话首跑验证。
- 每批对照第5节6项优势复核无倒退。

## 9. 【已否决 → 删除 codegraph】(原:MCP 自动化方案,作废)

> **决定(2026-07-06):放弃 codegraph,不做 MCP 自动集成,删除该技能。**
> 理由:①**不是必须**(核心流程不依赖;代码分析靠 Claude Code 原生 Read/Grep/Glob)
> ②**依赖高危**(@colbymchenry/codegraph 小众/个人维护/可能删包,gemini 联网查实)
> ③**实际很少真用**(多走 grep fallback)。
> **代码分析未来方向:原生 Read/Grep/Glob + "计划×代码对撞"用 grep/read 结构化做(对标 gstack plan-eng-review,无外部依赖)。**
> 完整决策记录:`docs/codegraph-decision.md`。删除影响:几乎零(3文件+5模板probe+1注册点,机械清理)。
> **待办改为:** [ ] 删除 codegraph(取证→清干净→门禁→codex对抗→给用户看) · [ ] arch-review 对撞改用 grep/read。
>
> ↓ 下方原"自动集成"调研内容**作废**,保留作历史参考。

### (作废·历史)原 MCP 自动化调研 — codegraph 自动注册
### MCP 清单(已查实)
- **codegraph MCP** — parax **唯一的 MCP**(npx @colbymchenry/codegraph)。
- **codex** — 是 **CLI 不是 MCP**(靠 PATH，机制不同)。
### 诉求 + 可行性
让插件自带并自动注册 codegraph MCP，装即用免手动配。**✅ 可行**(claude-code-guide 查官方文档确认)。配置:
```jsonc
// parax/.mcp.json
{ "mcpServers": { "codegraph": {
    "command": "npx", "args": ["@colbymchenry/codegraph"], "cwd": "${CLAUDE_PROJECT_DIR}" } } }
```
### 复杂度评估
- 部署 🟢低(加1个 .mcp.json) · 配置 🟢低(格式统一) · **正确性 🟡中(主要风险)**。
- 正确性风险:⚠️实测未验证(落地必须装插件 `/mcp` 实测) · ⚠️npx硬依赖(需node) · ⚠️索引绕不过(.codegraph/codegraph.db每项目要建) · ⚠️project scope要trust · ⚠️cwd要对。
### 后续别的 MCP 是否同机制
- **框架统一:** 所有 stdio MCP 都用同一个 .mcp.json 的 mcpServers 格式，加 MCP 就加一段。
- **个案评估:** 但每个 MCP 附加要求不同(env/API key/索引/依赖)，坑要各自评估。
### 方案(分两步)
1. 先做 MCP 自动注册(加 .mcp.json)——低成本高收益。
2. 索引暂不 SessionStart 硬 init——保留 grep fallback，"配了就可用、没索引先grep、按需再建"。硬init有慢/CI失败风险。
3. npx 依赖 README 标注。

## 10. 待办清单
**当前批(待 v2 复审+用户拍板):**
- [ ] 计划 v2:并入 codex 第1轮3点更正 → 复审到 AGREE
- [ ] 用户拍板产品形态(plan驱动可选管线)+三个根决定
- [ ] P0:review 去关需求(先全量 grep closure)
- [ ] P1:arch-review 对撞5条+防假阳性 · plan-review 复用映射
- [ ] codegraph MCP 自动注册(.mcp.json)→ codex对抗 → **实测/mcp验证** → 拍板
- [ ] README 删"待决问题"节；README 标注 node 依赖

**后续(💤):** P2测试细化 · 新技能 investigate/context-save-restore/health · 索引自动化评估 · plan 是否参考 spec 深化
