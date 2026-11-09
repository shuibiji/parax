/**
 * @fileoverview 验证清单共用表、消费方步骤和宿主派发规则
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {genChecklistSelection, genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

describe("gen-review-parallel-checklists", () => {

    test("every selected checklist has a real reference file", () => {
        const output = genChecklistSelection();
        const paths = [...output.matchAll(/`(references\/[^`]+\.md)`/g)].map((match) => match[1]!);
        expect(paths).toHaveLength(8);
        for (const path of paths) {
            expect(existsSync(join(import.meta.dir, "../skills/checklists", path)), path).toBe(true);
        }
        expect(output).toContain("Write-time never skips a scoped-in checklist");
    });
    test.each(["review", "ship"])("%s retains exact consumer step references", (consumer) => {
        const output = genReviewParallelChecklists(consumer);
        expect(output).toContain(consumer === "review" ? "Step 2.3" : "Step 9 item 4");
        expect(output).toContain(consumer === "review" ? "Step 4" : "Step 9 item 10");
        expect(output).toContain("no-diff");
        expect(output).toContain("unresolvable");
        expect(output).toContain("worktree-only");
    });
    test("rejects unregistered consumers", () => {
        expect(() => genReviewParallelChecklists("implement")).toThrow("unregistered skill");
    });
    test.each(["review", "ship"])("%s has no checklist round on the Codex host and runs foreground agents on Claude", (consumer) => {
        expect(genReviewParallelChecklists(consumer, "codex")).toBe("");
        const claude = genReviewParallelChecklists(consumer);
        expect(claude).toContain("Pass `run_in_background: false` on every checklist Agent call");
        expect(claude).toContain("If activated, launch ONE more subagent via the Agent tool with `run_in_background: false`.");
    });

    test("selects simplification only for a known scale over 100 lines, gated and forceable like other conditional checks", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("9. **Simplification** — if the scale is known (`baseState` is `resolved` or `worktree-only`) and `diffLines > 100`. Read `${PARAX_ROOT}/skills/checklists/references/simplification.md`.");
        expect(output).toContain("Apply the tags to the **conditional** checklists and simplification that passed scope selection");
        expect(output).toContain("`--<name>` (including `--simplification`) or `--all-checklists` force-include a checklist regardless of scope selection and gating. Apply them as the LAST selection step.");
        expect(output).toContain("A force-flagged checklist also runs when the small-diff rule skipped the round (it runs sequential there");
        expect(output).toContain("Exception: `no-diff` — an empty effective diff has nothing to check, so nothing can be forced against it.");
        expect(output).toContain("dispatch NOTHING (force flags included) and OMIT the `checklists` object.");
        expect(output).toContain("**No checklist runs** (nothing force-flagged) → OMIT the `checklists` object entirely");
        expect(output).toContain("**A checklist is force-flagged on and DOES run** → the object is present, so record the forced one normally (`dispatched:true`) and record each checklist skipped for the small diff as `{dispatched:false, reason:\"small-diff\"}`.");
        expect(output).toContain("LOAD all eight checklists and the simplification material");
        expect(genChecklistSelection()).not.toContain("simplification");
    });

    test("the simplification reviewer reports only unrequested structure in its own output shape", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("Categories: `delete` (dead code, unused extension points or speculative features that need no replacement), `stdlib`, `native`, `speculative` (a one-implementation abstraction, configuration nobody sets, or a layer with one caller), `shrink` (the same behavior in at least five fewer lines; show the shorter form).");
        expect(output).toContain("Keep tests, error paths, boundary handling, input validation, security measures and accessibility guarantees; necessary smoke tests, self-checks and explicitly required structure are not deletion targets.");
        expect(output).toContain("This checklist is advisory only: it reports structure suggestions, never defects; functional, security, compatibility and data defects belong to the other checklists. Output NO FINDINGS when there is no suggestion.");
        expect(output).toContain("Required fields: severity (always INFORMATIONAL), confidence, path, category, summary, advisory (always true), checklist (always simplification). Optional: line, fix, evidence, lines_removable");
    });

    test("suggestions are listed after normal findings, excluded from counts and score, and always asked", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("simplification suggestions last, each labeled [ADVISORY] in place of the severity");
        expect(output).toContain("N, X, Y and the quality score count only normal (non-advisory) findings.");
        expect(output).toContain("from THIS checklist round's merged non-advisory findings ONLY");
        expect(output).toContain("print `net: -N lines possible`");
        expect(output).toContain("simplification completed with no suggestions → print `Simplification: lean already — nothing to cut.`");
        expect(output).toContain("simplification not selected, or failed (including a review-integrity failure) → print neither line.");
        expect(output).toContain("except simplification suggestions, which are always ASK: even a mechanical one waits for the user's decision");
        expect(output).toContain("an unanswered one stays undecided and is never recorded as fixed or skipped.");
    });

    test("merges the same issue at the same location and boosts only cross-checklist confirmations", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("Merge reports of the same issue at the same location in this review into one, keeping the highest confidence.");
        expect(output).toContain("When the merged finding came from 2+ different checklists, tag **MULTI-CHECKLIST CONFIRMED ({checklist names})** and add 1 to its confidence (cap 10).");
    });

    test("normal findings use the fixed fields, omit test_stub for design-only findings, and non-JSON lines are skipped", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("Required fields: severity, confidence, path, category, summary, checklist. Optional: line, fix, evidence, test_stub.");
        expect(output).toContain("OMIT the `test_stub` field entirely for architectural or design-only findings");
        expect(output).toContain("Parse each checklist's JSON lines; skip `NO FINDINGS` and non-JSON lines.");
    });

    test("a checklist that returns only the review-integrity failure is recorded as an error", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("A checklist that returned the one-line review-integrity failure also did not complete: keep that CRITICAL finding in the report and record the checklist as `{dispatched:false, reason:\"error\"}`.");
        expect(output).toContain("or returned only the review-integrity failure, so it produced no review result");
    });

    test("shows findings by the five confidence tiers", () => {
        expect(genReviewParallelChecklists("review").replace(/\s+/g, " ")).toContain("9-10 and 7-8 show normally, 5-6 show with a caveat, 3-4 go to the appendix only, and 1-2 are reported only when the severity would be P0.");
    });

    test("the gap sweep receives suggestions with their attribute and a failed sweep is recorded as an error", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("**Activation:** `diffLines > 200` OR any checklist produced a CRITICAL finding OR `baseState` is `unresolvable`.");
        expect(output).toContain("Gap sweep did NOT trigger → omit it from the object entirely (not applicable, not a skip).");
        expect(output).toContain("The merged normal findings and simplification suggestions from the step above, each with its `advisory` attribute");
        expect(output).toContain("record the gap sweep as `{dispatched:false, reason:\"error\"}`, and continue; a failed sweep is never a successful NO FINDINGS.");
    });

    test("records simplification hits and keeps round-only fields out of the formal ledger", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("Simplification counts like any other completed checklist: `findings` is every suggestion it returned this round, each counted as informational.");
        expect(output).toContain("zero findings are recorded as zero, never skipped.");
        expect(output).toContain("`advisory` and `lines_removable` belong to this round's results only; the formal ledger keeps its existing fields.");
        expect(output).toContain("an undecided suggestion is not recorded as handled.");
    });
});


test.each([50, 200])("counts %i added and removed increment lines in generated Bash", (count) => {
    const root = mkdtempSync(join(tmpdir(), "parax-diff-scale-"));
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(join(home, "tmp"));
    const env: NodeJS.ProcessEnv = {...process.env, HOME: home, TMPDIR: join(home, "tmp"), PARAX_STATE_ROOT: join(home, ".parax")};
    for (const key of Object.keys(env)) {
        if (key.startsWith("GIT_")) {
            delete env[key];
        }
    }
    /**
     * 在隔离仓库运行命令并检查退出码
     * @param args 完整命令参数
     */
    const run = (args: string[]): string => {
        const result = spawnSync(args[0]!, args.slice(1), {cwd: repo, env, encoding: "utf8"});
        expect(result.status, result.stderr).toBe(0);
        return result.stdout;
    };
    try {
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"--counter;\n".repeat(count / 2)}`);
        run(["git", "add", "counter.ts"]);
        run(["git", "commit", "-qm", "seed"]);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"++counter;\n".repeat(count / 2)}`);
        const output = genReviewParallelChecklists("review");
        const block = output.match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replaceAll("<base>", "main")
            .replaceAll("${PARAX_ROOT}", join(import.meta.dir, ".."));
        expect(run(["git", "diff", "--numstat", "HEAD"]).trim())
            .toBe(`${count / 2}\t${count / 2}\tcounter.ts`);
        expect(run(["bash", "-c", script]))
            .toContain(`baseState: worktree-only | diffLines: ${count}`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test("generated Bash reports an unresolvable base as unresolvable with a fake zero", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-diff-scale-unresolvable-"));
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(join(home, "tmp"));
    const env: NodeJS.ProcessEnv = {...process.env, HOME: home, TMPDIR: join(home, "tmp"), PARAX_STATE_ROOT: join(home, ".parax")};
    for (const key of Object.keys(env)) {
        if (key.startsWith("GIT_")) {
            delete env[key];
        }
    }
    /**
     * 在隔离仓库运行命令并检查退出码
     * @param args 完整命令参数
     */
    const run = (args: string[]): string => {
        const result = spawnSync(args[0]!, args.slice(1), {cwd: repo, env, encoding: "utf8"});
        expect(result.status, result.stderr).toBe(0);
        return result.stdout;
    };
    try {
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "counter.ts"), "let counter = 0;\n");
        run(["git", "add", "counter.ts"]);
        run(["git", "commit", "-qm", "seed"]);
        const block = genReviewParallelChecklists("review").match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replaceAll("<base>", "missing-base")
            .replaceAll("${PARAX_ROOT}", join(import.meta.dir, ".."));
        expect(run(["bash", "-c", script])).toContain("baseState: unresolvable | diffLines: 0");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});


for (const consumer of ["review", "ship"]) {
    test.each(["scope", "stats", "learning"])(`${consumer} preserves %s arguments with a spaced installation path`, (kind) => {
        const root = mkdtempSync(join(tmpdir(), "parax-checklist-paths-"));
        try {
            const output = genReviewParallelChecklists(consumer);
            const commands = [
                ...[...output.matchAll(/```bash\n([\s\S]*?)```/g)]
                    .flatMap((match) => match[1]!.split("\n").filter((line) => line.startsWith("bun "))),
                ...[...output.matchAll(/`(bun [^`\n]+)`/g)].map((match) => match[1]!),
            ];
            expect(commands).toHaveLength(3);
            const index = kind === "scope" ? 0 : kind === "stats" ? 1 : 2;
            const command = commands[index]!.replaceAll("<base>", "main");
            const script = ["parax-diff-scope.ts", "parax-checklist-stats.ts", "parax-learning.ts"][index]!;
            const args = kind === "scope" ? ["main"] : kind === "stats" ? []
                : ["search", "--type", "pitfall", "--query", "<checklist-name>", "--limit", "5"];
            for (const name of ["runtime", "runtime with spaces"]) {
                const runtime = join(root, name);
                mkdirSync(join(runtime, "bin"), {recursive: true});
                writeFileSync(join(runtime, "bin", script), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text()}));\n");
                const result = spawnSync("bash", ["-c", command], {
                    cwd: root,
                    env: {...process.env, HOME: root, PARAX_ROOT: runtime},
                    input: "",
                    encoding: "utf8",
                    timeout: 10000,
                });
                expect(result.status, result.stderr).toBe(0);
                expect(result.stdout).toBe(`${JSON.stringify({args, input: ""})}\n`);
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test.each(["empty", "partial"])(`${consumer} reports unresolvable when untracked enumeration fails with %s output`, (mode) => {
        const root = mkdtempSync(join(tmpdir(), "parax-checklist-inventory-"));
        try {
            const bin = join(root, "mock-bin");
            const runtime = join(root, "runtime");
            mkdirSync(bin);
            mkdirSync(join(runtime, "bin"), {recursive: true});
            writeFileSync(join(runtime, "bin", "parax-diff-scope.ts"), 'console.log("SCOPE_BACKEND=true");\n');
            writeFileSync(join(root, "untracked.ts"), "let value = 1;\n");
            writeFileSync(join(bin, "git"), [
                "#!/usr/bin/env bash",
                'case "$1" in',
                '  merge-base|rev-parse) echo fixture-base ;;',
                '  diff) ;;',
                '  ls-files)',
                '    if [ -p /dev/stdout ]; then',
                '      if [ "$INVENTORY_MODE" = partial ]; then',
                "        printf '%s\\0' untracked.ts",
                '      fi',
                '      echo "fixture inventory failure" >&2',
                '      exit 7',
                '    fi ;;',
                '  *) exit 2 ;;',
                'esac',
                '',
            ].join("\n"), {mode: 0o755});
            const block = genReviewParallelChecklists(consumer).match(/```bash\n([\s\S]*?)```/)?.[1];
            expect(block).toBeDefined();
            const result = spawnSync("bash", ["-c", block!.replaceAll("<base>", "main")], {
                cwd: root,
                env: {...process.env, HOME: root, PARAX_ROOT: runtime, PATH: `${bin}:${process.env["PATH"] ?? ""}`, INVENTORY_MODE: mode},
                input: "",
                encoding: "utf8",
                timeout: 10000,
            });
            expect(result.status, result.stderr).toBe(0);
            expect(result.stderr).toContain("fixture inventory failure");
            expect(result.stdout).toContain("baseState: unresolvable | diffLines: 0");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
}
