# codegraph 技能删除方案

> 决定:放弃 codegraph(2026-07-06,记录于 docs/roadmap.md §9)
> 决策文件:docs/codegraph-decision.md(记录决定理由,本文件是技术执行方案)

## 引用点全量清单(已由 codex 独立核实)

### A. 删除整个技能目录
- `skills/codegraph/` 整个目录(含 SKILL.md.tmpl、SKILL.md、`references/tool-outputs.md`)

### B. 删除 1 个 bin 工具
- `bin/parax-codegraph.ts`

### C. 删除 1 个生成器文件
- `scripts/generators/gen-codegraph-probe.ts`

### D. 生成器注册(scripts/generators/index.ts,3处)
- import 行(第10行):删除 `import { genCodegraphProbe } from "./gen-codegraph-probe.ts";`
- type 注释行(第68行):删除 `CODEGRAPH_PROBE` 相关注释
- RESOLVERS 注册(第69行):删除 `CODEGRAPH_PROBE: () => genCodegraphProbe(),`

### E. 6 个技能模板中删除 `{{CODEGRAPH_PROBE}}` token
(原以为5个,codex 独立核实结果为 6 个)
- `skills/plan/SKILL.md.tmpl`(line ~273)
- `skills/autoplan/SKILL.md.tmpl`(line ~152)
- `skills/plan-review/SKILL.md.tmpl`(line ~53)
- `skills/plan-arch-review/SKILL.md.tmpl`(line ~121)
- `skills/implement/SKILL.md.tmpl`(line ~141)
- `skills/review/SKILL.md.tmpl`(line ~80)

### F. 管线成员引用说明中删除 codegraph 提及
- `skills/plan/SKILL.md.tmpl`:plan 技能中 codegraph probe 使用说明
- `skills/plan-review/SKILL.md.tmpl`:plan-review 中 codegraph 引用
- `skills/plan-arch-review/SKILL.md.tmpl`:arch-review 中 codegraph 引用
- `skills/review/SKILL.md.tmpl`:review 中 codegraph 引用
- `skills/implement/SKILL.md.tmpl`:implement 中 codegraph 引用
- `skills/autoplan/SKILL.md.tmpl`:autoplan 中 codegraph 引用

### G. 清理 .gitignore
- `.gitignore` 第22行:删除 `.codegraph/` 忽略项(codex 核实)

### H. 文档更新
- `docs/roadmap.md` §9:已标"已否决",引用 `docs/codegraph-decision.md`
- `docs/codegraph-integration-plan.md`:删除或标"作废"(旧集成方案内容)
- 新建 `docs/codegraph-decision.md`:记录决定理由(roadmap 引用)

### I. 本地清理(不进入 git,提示用户自行执行)
- `rm -rf .codegraph/`(项目本地索引,被 .gitignore 忽略,不在 git 里)

## 引用点分类汇总

| 类别 | 数量 | 操作 |
|---|---|---|
| 技能目录 | 1(含 references) | 整个删除 |
| bin 工具 | 1 | 删除 |
| 生成器文件 | 1 | 删除 |
| 生成器注册(index.ts) | 3处 | 删除行 |
| 模板 token | 6 个 skill | 删除 `{{CODEGRAPH_PROBE}}` |
| 散文引用 | 6 个 skill | grep 逐处删 codegraph 描述句 |
| .gitignore | 1行 | 删除 |
| 文档 | 3个 | roadmap(已改)/新 decision/删 integration-plan |
| 本地清理 | .codegraph/ | 提示用户,不进 git |

## 验证(执行前+后)
- V0(执行前全量摸底):`grep -rn "codegraph\|Codegraph\|CODEGRAPH" --include="*.tmpl" --include="*.ts" --include="*.md" --include="*.json" . | grep -v node_modules | grep -v ".git/" | grep -v "docs/codegraph-" | grep -v "docs/roadmap"`
- V1(执行后零残留):同一命令,输出必须 == 0(白名单:docs/codegraph-removal-plan.md、docs/codegraph-decision.md、docs/roadmap.md 里的"codegraph"词汇,属决策记录)
- V2:build 17/tsc/eslint/check ALL PASS
- V3:codex 收口审查 → AGREE → 提交

## 执行后验证通过标准
1. `bun scripts/build-skills.ts` 构建17个SKILL.md无报错,模板无残留 `{{` 占位符
2. `bun run check` ALL PASS(sync 门提交即绿)
3. tsc/eslint 全绿
4. 全仓 grep(非白名单) codegraph=0
