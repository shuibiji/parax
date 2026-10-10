# gen-base-branch-detect

`scripts/resolvers/gen-base-branch-detect.ts`

## Purpose

`{{BASE_BRANCH_DETECT}}`，由 codex、implement、plan-case-review、plan-design-review、plan-review、review、ship 使用：做差异之前，先确定代码托管平台和要比较的基线分支。

## Flow

```text
bun ${PARAX_ROOT}/bin/parax-base-branch.ts
  依次尝试：已开的 PR/MR 的目标分支（gh 或 glab）─▶ 仓库默认分支 ─▶ git symbolic-ref refs/remotes/origin/HEAD
           ─▶ origin/main ─▶ origin/master ─▶ 都不行就用 main
  打印 PLATFORM: github|gitlab|unknown 和 BASE_BRANCH: <名字>
codex ─▶ 标题是 “Step 0.5 — Resolve the base branch”：评审和质疑的提示都要用真实基线，不能留下 <base> 字面，
         否则 merge-base 为空，差异和评审关卡都没有意义；把 BASE_BRANCH 代入后面所有提示里的 <base>
其他 ─▶ 标题是 “Detect platform and base branch”：之后所有 git diff、log、merge-base、fetch、merge
        和其他需要基线的命令，凡是说“基线分支”或写 <base> 的地方都代入 BASE_BRANCH
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| codex | Codex 版说明 | `genBaseBranchDetect("codex")`（`:49`） | `test/gen-base-branch-detect.test.ts`：Codex 版要求代入基线 |
| 其他 | 通用版说明 | `genBaseBranchDetect(...)` | `test/gen-base-branch-detect.test.ts`：通用版的查找顺序和两行输出 |

## Dependencies

`bin/parax-base-branch.ts`（查找顺序和输出与上面一致）。

## Tests

`test/gen-base-branch-detect.test.ts`。
