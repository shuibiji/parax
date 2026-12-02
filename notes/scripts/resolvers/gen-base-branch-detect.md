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
  其余八个入口 ─▶ ## Detect platform and base branch；命令无参数

使用时：首次比较代码改动前，按所选段落的参数运行 bun "${PARAX_ROOT}/bin/parax-base-branch.ts"
  origin 地址：先匹配 github.com（GitHub），再匹配 gitlab（GitLab），首次命中即采用
  地址均未命中才查登录：先 gh（GitHub），再 glab（GitLab），首次成功即采用；均未成功则记为 unknown
  已识别平台 ─▶ 用对应工具查当前 PR/MR 的目标分支；没取到再查仓库默认分支，取到即采用
  平台未知或平台查询均无结果 ─▶ 按以下顺序确定 BASE_BRANCH，命中后不再往下查
    git symbolic-ref refs/remotes/origin/HEAD 成功 ─▶ 去掉目标引用的 refs/remotes/origin/ 前缀，保留完整分支名
    origin/main 存在 ─▶ main
    origin/master 存在 ─▶ master
    都没取到 ─▶ 有 --fallback-base 就取传入值；无参数就取 main
  依次打印两行：PLATFORM: github|gitlab|unknown 和 BASE_BRANCH: <名字>
  codex：提示词使用默认基线时，用打印的 BASE_BRANCH 替换 <base>；Git 找不到对应引用时，这次分支比较无法进行
  ship：直接用打印的 BASE_BRANCH 作为交付分支名；Git 比较引用按 Ship 的 Selection, Branch and Scope 选取
  其余八个入口：后续 git diff、log、merge-base、fetch、merge 和其他需要基线的命令使用打印的 BASE_BRANCH
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| ship | 在 Step 1 生成三级子标题，命令用 `--fallback-base` 传入已校验的 `status.base`；直接用打印的 `BASE_BRANCH` 作为交付分支名，Git 比较引用按 [Ship 预检](../../ship-doc.md#selection-branch-and-scope)选取 | `genBaseBranchDetect("ship")` | `test/gen-base-branch-detect.test.ts`：核对标题层级和生成命令实际传入的策略值 |
| codex | 二级标题，无参调用。提示词使用默认基线时，用 `BASE_BRANCH` 替换 `<base>`；Git 找不到该引用时，这次分支比较无法进行 | `genBaseBranchDetect("codex")` | `test/gen-base-branch-detect.test.ts`：核对生成文字中的替换条件和引用缺失对比较的影响 |
| 其余八个入口 | 通用二级标题，无参调用。后续需要基线的命令使用打印的 `BASE_BRANCH`，代入“基线分支”或 `<base>` | `genBaseBranchDetect(...)` | `test/gen-base-branch-detect.test.ts`：核对生成文字中的查找顺序、两个输出字段和基线用法 |
| 平台判定 | 地址按 `github.com`、`gitlab` 的顺序匹配；均未命中才按 `gh`、`glab` 的顺序查登录。首次命中即选定平台，只用对应工具；均未命中则记为 `unknown` | `bin/parax-base-branch.ts` | 三种平台结果 |
| 已识别平台的基线查询 | 先取该平台 PR/MR 的目标分支，再取仓库默认分支；命中即返回，查不到转 Git 回退 | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：核对平台查询顺序，命中 `main` 也直接使用 |
| 平台未知或平台查询失败 | 按顺序取第一个命中项：`origin/HEAD` 取目标引用去掉 `refs/remotes/origin/` 前缀后的分支名；`origin/main` 取 `main`；`origin/master` 取 `master` | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：核对 Git 回退顺序，命中值优先于传入值 |
| 整条探测链落空 | 有 `--fallback-base` 时取其值，无参数时取 `main` | `bin/parax-base-branch.ts` | `test/base-branch.test.ts`：传 `trunk` 得 `trunk`，无参数得 `main` |

## Dependencies

`bin/parax-base-branch.ts`（平台判定、查找顺序和输出与上面一致）。

## Tests

`test/gen-base-branch-detect.test.ts` 核对生成段落、命令和参数；`test/base-branch.test.ts` 执行 CLI，核对两行输出和各分支结果。Ship Step 1 的调用顺序由 `test/branch-guard.test.ts` 验证。
