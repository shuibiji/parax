# gen-base-branch-detect

`scripts/resolvers/gen-base-branch-detect.ts`

## Purpose

`{{BASE_BRANCH_DETECT}}`，由 autoplan、codex、implement、plan-case-review、plan-design-review、plan-review、qa、qa-only、review、ship 使用：比较代码改动之前，先确定代码托管平台和要比较的基线分支。

平台判定：origin 地址含 github.com 为 GitHub，含 gitlab 为 GitLab；地址认不出时，gh 登录可用为 GitHub，glab 登录可用为 GitLab；两个都确认不了登录时记为 unknown，只用 git。认出平台后只用对应的命令行工具查 PR/MR 和默认分支，查不到再用 git 的回退顺序。

## Flow

```text
bun "${PARAX_ROOT}/bin/parax-base-branch.ts"
  平台：origin 地址 ─▶ 认不出看 gh／glab 登录 ─▶ 两个都确认不了就记为 unknown，直接从 git symbolic-ref 开始
  依次尝试：已开的 PR/MR 的目标分支（只用对应平台的工具）─▶ 仓库默认分支 ─▶ git symbolic-ref refs/remotes/origin/HEAD
           ─▶ origin/main ─▶ origin/master ─▶ 都不行就用 main
  打印 PLATFORM: github|gitlab|unknown 和 BASE_BRANCH: <名字>
codex ─▶ 标题是 “Step 0.5 — Resolve the base branch”：把实际分支名填进评审和质疑用的提示词里的 <base>，
         不填的话算不出共同祖先，也就没法据此评审本分支的改动；把 BASE_BRANCH 代入后面所有提示里的 <base>
其他 ─▶ 标题是 “Detect platform and base branch”：之后所有 git diff、log、merge-base、fetch、merge
        和其他需要基线的命令，凡是说“基线分支”或写 <base> 的地方都代入 BASE_BRANCH
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| codex | codex Skill 专用说明 | `genBaseBranchDetect("codex")`（`:49`） | `test/gen-base-branch-detect.test.ts`：codex 专用说明要求代入基线 |
| 其他 | 通用版说明 | `genBaseBranchDetect(...)` | `test/gen-base-branch-detect.test.ts`：通用版的查找顺序和两行输出 |
| 平台判定 | 地址、再看登录、两个都确认不了就记为 unknown；认出后只用对应工具 | `bin/parax-base-branch.ts` | 三种平台结果 |
| 已识别平台的基线查询 | 先取该平台PR/MR的目标分支，再取仓库默认分支；命中即返回，查不到转Git回退 | `bin/parax-base-branch.ts` | 对照平台查询顺序及失败出口 |
| 平台未知或平台查询失败 | 依次取origin/HEAD、origin/main、origin/master，命中即返回；都查不到则用main | `bin/parax-base-branch.ts` | 对照Git回退顺序；隔离执行所有命令不可用时的unknown/main出口 |

## Dependencies

`bin/parax-base-branch.ts`（平台判定、查找顺序和输出与上面一致）。

## Tests

`test/gen-base-branch-detect.test.ts`。
