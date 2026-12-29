# gen-base-branch-detect

`scripts/resolvers/gen-base-branch-detect.ts`

## Purpose

`{{BASE_BRANCH_DETECT}}`，由 autoplan、codex、implement、plan-case-review、plan-design-review、plan-review、qa、qa-only、review、ship 使用：比较代码改动之前，先确定代码托管平台和要比较的基线分支。

平台判定：先看 origin 地址是否含 `github.com`，命中就选 GitHub；未命中再看是否含 `gitlab`，命中就选 GitLab。地址两项都未命中才查登录：先查 `gh`，成功就选 GitHub；未成功再查 `glab`，成功就选 GitLab。两者都未成功时记为 unknown，只用 git。认出平台后只用对应的命令行工具查 PR/MR 和默认分支，查不到再用 git 的回退顺序。

Ship 在 [Step 1 预检](../../ship-doc.md#selection-branch-and-scope) 中展开 `### Detect platform and base branch`，用 `--fallback-base` 传入已校验的 `status.base`。其余九个入口保留各自的二级标题，无参调用。CLI 直接返回探测链中第一个命中的分支，包括 `main`。整条链都没有结果时才用传入值；无参数时取 `main`。

## Flow

```text
构建时：genBaseBranchDetect(skillName) 返回 Markdown
  ship  ─▶ ### Detect platform and base branch；命令带 --fallback-base，值取已校验的 status.base
  codex ─▶ ## Step 0.5 — Resolve the base branch；命令无参数
  review ─▶ 通用正文，另附 BASE_SOURCE: fallback 和 Step 0 选择规则
  其余七个入口 ─▶ ## Detect platform and base branch；命令无参数

使用时：首次比较代码改动前，按所选段落的参数运行 bun "${PARAX_ROOT}/bin/parax-base-branch.ts"
  origin 地址：先匹配 github.com（GitHub），再匹配 gitlab（GitLab），首次命中即采用
  地址均未命中才查登录：先 gh（GitHub），再 glab（GitLab），首次成功即采用；均未成功则记为 unknown
  已识别平台 ─▶ 用对应工具查当前 PR/MR 的目标分支；没取到再查仓库默认分支，取到即采用
  平台未知或平台查询均无结果 ─▶ 按以下顺序确定 BASE_BRANCH，命中后不再往下查
    git symbolic-ref refs/remotes/origin/HEAD 成功 ─▶ 去掉目标引用的 refs/remotes/origin/ 前缀，保留完整分支名
    refs/remotes/origin/main 存在 ─▶ main
    refs/remotes/origin/master 存在 ─▶ master
    都没取到 ─▶ 向 stderr 打印 BASE_SOURCE: fallback；有 --fallback-base 就取传入值；无参数就取 main
  stdout 依次打印两行：PLATFORM: github|gitlab|unknown 和 BASE_BRANCH: <名字>
  review：仅在有回退标记时把 main 视作默认值；Step 0 另选 status.base 时同步更新 BASE_BRANCH，供 fetch、merge-base 与版本建议共用
  codex：提示词使用默认基线时，用打印的 BASE_BRANCH 替换 <base>；Git 找不到对应引用时，这次分支比较无法进行
  ship：交付时使用打印的 PLATFORM；需要分支名时，用 BASE_BRANCH 替换 <base>。Git 比较使用 Step 1 选定的引用
  review 和其余七个入口：BASE_BRANCH 是不带远端前缀的分支名。git fetch origin <base> 等需要分支名的命令直接用它；命令已写 origin/<base> 时，只替换 <base>。若只有远端跟踪引用，本地 git diff、log、merge-base、merge 使用 refs/remotes/origin/<base>
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| ship | 在 Step 1 生成三级子标题，命令用 `--fallback-base` 传入已校验的 `status.base`；交付时使用打印的 `PLATFORM`，交付命令的 `<base>` 用 `BASE_BRANCH` 替换。Git 比较使用 [Step 1 预检](../../ship-doc.md#selection-branch-and-scope)选定的引用 | `genBaseBranchDetect("ship")` | `test/gen-base-branch-detect.test.ts`：执行命令核对策略回退值；核对标题、交付平台、分支名和 Step 1 的比较引用说明 |
| codex | 二级标题，无参调用。提示词使用默认基线时，用 `BASE_BRANCH` 替换 `<base>`；Git 找不到该引用时，这次分支比较无法进行 | `genBaseBranchDetect("codex")` | `test/gen-base-branch-detect.test.ts`：核对生成文字中的替换条件和引用缺失对比较的影响 |
| review | 通用正文后说明只有 stderr 带 `BASE_SOURCE: fallback` 才把 `main` 视为回退；Step 0 选 `status.base` 后同步 `BASE_BRANCH`，用于抓取、比较和版本建议 | `genBaseBranchDetect("review")` | `test/gen-base-branch-detect.test.ts` 核对两条追加规则 |
| 其余七个入口 | 通用二级标题，无参调用。`git fetch origin <base>` 等命令的分支名参数使用打印的 `BASE_BRANCH`；命令已写 `origin/<base>` 时只替换 `<base>`。若只有远端跟踪引用，本地 `git diff`、`git log`、`git merge-base`、`git merge` 使用 `refs/remotes/origin/<base>` | `genBaseBranchDetect(...)` | `test/gen-base-branch-detect.test.ts`：核对生成文字中的查找顺序、两个输出字段、分支名参数和远端跟踪引用的用法 |
| 平台判定 | 地址按 `github.com`、`gitlab` 的顺序匹配；均未命中才按 `gh`、`glab` 的顺序查登录。首次命中即选定平台，只用对应工具；均未命中则记为 `unknown` | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：核对 GitHub、GitLab 和 `unknown` 的输出、对应平台工具的调用，以及未知地址下的登录探测顺序 |
| 已识别平台的基线查询 | 先取该平台 PR/MR 的目标分支，再取仓库默认分支；命中即返回，查不到转 Git 回退 | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：核对平台查询顺序，命中 `main` 也直接使用 |
| 平台未知或平台查询失败 | 按顺序取第一个命中项：`origin/HEAD` 取目标引用去掉 `refs/remotes/origin/` 前缀后的分支名；`refs/remotes/origin/main` 取 `main`；`refs/remotes/origin/master` 取 `master` | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：核对 Git 回退顺序，命中值优先于传入值 |
| 整条探测链落空 | 仅此时向 stderr 打印 `BASE_SOURCE: fallback`。有 `--fallback-base` 时取其值，无参数时取 `main` | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：传 `trunk` 得 `trunk`，无参数得 `main` |

## Dependencies

`bin/parax-base-branch.ts`（平台判定、查找顺序和输出与上面一致）。

## Tests

- `test/gen-base-branch-detect.test.ts` 执行 review、codex、ship 的生成命令，核对参数、输出、回退诊断及四个分支的基线说明。
- `test/base-branch.test.ts` 在隔离仓库执行 CLI，核对平台选择、分支查找顺序、回退值、同名标签、两行输出和回退标记。
- `test/base-branch-wiring.test.ts` 按十个入口核对模板占位与生成命令，并检查所有使用 `<base>` 的主文件和分段能否找到探测说明。
- `test/branch-guard.test.ts` 核对 Ship 在分支获准后执行探测，再用选定的引用比较。
- `test/touchfiles.test.ts` 核对单改生成器或 CLI 时会选中 Codex 真实测试。
- `test/skill-e2e-codex-real.test.ts` 的默认 Review 和 Challenge 场景使用只有远端跟踪引用的基线，核对探测命令、Review 实参和 Challenge 题面中的引用。
