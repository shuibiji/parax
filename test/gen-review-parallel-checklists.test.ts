/**
 * @fileoverview 验证清单共用表、消费方步骤和宿主派发规则
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {delimiter, join} from "node:path";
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
        expect(output).not.toContain(consumer === "review" ? "Step 9 item" : "Step 2.3");
        expect(output).toContain(consumer === "review" ? "Step 4" : "Step 9 item 10");
        expect(output).toContain("no-diff");
        expect(output).toContain("unresolvable");
        expect(output).toContain("worktree-only");
    });
    test("rejects unregistered consumers on all hosts", () => {
        for (const host of ["claude", "codex", "agy"] as const) {
            expect(() => genReviewParallelChecklists("implement", host)).toThrow("unregistered skill");
        }
    });
    test.each(["review", "ship"])("%s collects native Codex tasks and runs foreground agents on Claude", (consumer) => {
        const codex = genReviewParallelChecklists(consumer, "codex");
        const domain = codex.slice(codex.indexOf("**Parallel dispatch.**"), codex.indexOf("### Merge findings"));
        const gap = codex.slice(codex.indexOf("### Gap sweep"), codex.indexOf("### Record hit rates"));
        expect(domain).toContain("whole batch before waiting");
        expect(domain).toContain("checklist_data_migration");
        expect(gap).toContain('once with `task_name: "checklist_gap_sweep"`');
        for (const dispatch of [domain, gap]) {
            for (const marker of ["spawn_agent", 'fork_turns: "none"', "returned canonical `task_name`"]) {
                expect(dispatch).toContain(marker);
            }
        }
        for (const marker of ["FINAL_ANSWER", "Sender", "Payload", "wait_agent", "timeout_ms: 300000"]) {
            expect(domain).toContain(marker);
        }
        expect(domain).toContain("Handle user input first: honor requests to pause, stop or change the review");
        expect(domain).toContain("use its `Payload` as that checklist's result, regardless of arrival order");
        expect(domain).toMatch(/A wait timeout[^\n]*?leaves the task open/);
        expect(domain).toContain("without busy-polling or starting a replacement");
        expect(domain).toMatch(/dispatch creates no task[^\n]+dispatched:false, reason:"error"/);
        expect(gap).toContain("Collect its result using the rules under **Parallel dispatch**.");
        const claude = genReviewParallelChecklists(consumer);
        expect(claude).toContain("launch all selected checklist reviewers in one message if the line count is unknown or `diffLines >= 50`");
        expect(claude).toContain("Pass `run_in_background: false` on every checklist Agent call");
        expect(claude).toContain("If activated, launch ONE more subagent via the Agent tool with `run_in_background: false`.");
    });

    test.each(["review", "ship"])("%s waits for matching AGY results in both domain and gap reviews", (consumer) => {
        const output = genReviewParallelChecklists(consumer, "agy");
        const domain = output.slice(output.indexOf("**Parallel dispatch.**"), output.indexOf("### Merge findings"));
        const gap = output.slice(output.indexOf("### Gap sweep"), output.indexOf("### Record hit rates"));
        for (const stage of [domain, gap]) {
            expect(stage).toContain("`invoke_subagent`");
            expect(stage).toContain("`run_command`");
            expect(stage).toContain("`read_file`");
            expect(stage).toContain("read-only");
            expect(stage).not.toMatch(/Agent tool|run_in_background|spawn_agent|wait_agent/);
        }
        expect(domain).toContain("whole batch before waiting");
        expect(domain).toContain(consumer === "review" ? "Step 2.3" : "Step 9 item 4");
        expect(domain).toContain("`send_message`");
        expect(domain).toContain("terminal result");
        expect(domain).toContain("wait timeout");
        expect(domain).toContain('dispatched:false, reason:"error"');
        expect(gap).toContain("Collect its result using the rules under **Parallel dispatch**.");
    });

    test("selects simplification only for a known scale over 100 lines, gated and forceable like other conditional checks", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("9. **Simplification** — if the scale is known (`baseState` is `resolved` or `worktree-only`) and `diffLines > 100`. Read `${PARAX_ROOT}/skills/checklists/references/simplification.md`.");
        expect(output).toContain("Apply tags only to in-scope conditional checklists, including simplification, that the user did not force on:");
        expect(output).toContain("`--<name>` (including `--simplification`) or `--all-checklists` force-include a checklist regardless of scope selection and gating. Apply them as the LAST selection step.");
        expect(output).toContain("A force-flagged checklist also runs when the small-diff rule skipped the round (it runs sequential there");
        expect(output).toContain("Exception: `no-diff` — an empty effective diff has nothing to check, so nothing can be forced against it.");
        expect(output).toContain("dispatch NOTHING (force flags included) and OMIT the `checklists` object.");
        expect(output).toContain("**No checklist runs** (nothing force-flagged) → OMIT the `checklists` object entirely");
        expect(output).toContain('If any checklists are forced on, include `checklists`. Record each forced check that completed successfully as `dispatched:true`, each failed check as `{dispatched:false, reason:"error"}`, and checks skipped for the small diff as `{dispatched:false, reason:"small-diff"}`.');
        expect(output).toContain("Skipped: [names] (small-diff)");
        expect(output).toContain("LOAD all eight checklists and the simplification material");
        expect(genChecklistSelection()).not.toContain("simplification");
    });

    test.each(["claude", "codex", "agy"])("%s distinguishes a missing target from a failed line count", (host) => {
        const output = genReviewParallelChecklists("review", host);
        const selection = output.slice(output.indexOf("### Select checklists"), output.indexOf("**If `baseState` is `no-diff`"));
        expect(selection).toContain("If `REPO_ROOT` or `DIFF_BASE` is empty, the parent reports one CRITICAL `review-integrity` finding");
        expect(selection).toContain('Record all eight domain checklists and simplification as `{dispatched:false, reason:"error"}`');
        expect(selection).toContain("Do not read checklist material, query learnings, dispatch tasks or activate the gap sweep.");
        expect(selection).toContain("If both values are present, only the line count failed. LOAD all eight checklists and the simplification material, then run them in parallel.");
        expect(output).toContain("**Parallel dispatch.** With nonempty `REPO_ROOT` and `DIFF_BASE`");
    });

    test("only a complete NUL-terminated inventory establishes the checklist size", () => {
        const block = genReviewParallelChecklists("review").match(/```bash\n([\s\S]*?)```/)![1]!;
        expect(block).toContain("git ls-files --others --exclude-standard -z && printf '\\0'");
        expect(block).not.toContain('wait "$!"');
    });

    test("selection and both checklist prompts inherit the authorized read scope", () => {
        const output = genReviewParallelChecklists("review");
        expect(output.split("```bash")[0]).toContain("only for a repository-wide target");
        const [domain, sweep] = output.split("### Gap sweep");
        for (const prompt of [domain, sweep]) {
            expect(prompt).toContain("Authorized paths: {exact read scope}");
            expect(prompt).toContain("use only the authorized patch and untracked inventory");
            expect(prompt).toContain("Repository root: {REPO_ROOT}. Diff base: {DIFF_BASE}");
            expect(prompt).toContain("the actual diagnostic and any known exit status in `evidence`");
            expect(prompt).toContain("If REPO_ROOT or DIFF_BASE is empty, report the missing input and include any diagnostic supplied with the review state.");
        }
    });

    test("keeps the selected base for both readers and skips only unavailable history", () => {
        const output = genReviewParallelChecklists("review");
        expect(output.match(/git merge-base/g)).toHaveLength(2);
        expect(output).toContain('git merge-base "refs/remotes/origin/$BASE_BRANCH" HEAD 2>/dev/null || git merge-base "refs/heads/$BASE_BRANCH" HEAD');
        expect(output).toContain("skip historical gating for this run");
        expect(output).toContain("Skip this lookup if there is no in-scope checklist that history could remove.");
    });

    test("the domain and gap examples parse as JSON lines", () => {
        const output = genReviewParallelChecklists("review");
        const examples = [...output.matchAll(/^\s*`(\{[^\n]+\})`\n\s*Required fields:/gm)];
        expect(examples).toHaveLength(2);
        for (const [, line] of examples) {
            const finding = JSON.parse(line!);
            expect(["CRITICAL", "INFORMATIONAL"]).toContain(finding.severity);
            expect(typeof finding.confidence).toBe("number");
        }
    });

    test("the simplification task uses the output protocol and example in its supplied material", () => {
        const text = genReviewParallelChecklists("review");
        const formats = text.split('{full checklist text}"')[1]!;
        const advice = formats.split("**Ordinary findings format:**")[0]!;
        expect(advice).toContain("Follow the Output section of the supplied `simplification.md` checklist.");
        const material = readFileSync(join(import.meta.dir, "../skills/checklists/references/simplification.md"), "utf8");
        const example = material.split("## Output")[1]!.match(/^`(\{[^\n]+\})`$/m)![1]!;
        expect(JSON.parse(example)).toMatchObject({
            severity: "INFORMATIONAL", confidence: expect.any(Number), path: expect.any(String),
            category: "native", summary: expect.any(String), advisory: true, checklist: "simplification",
        });
    });

    test("suggestions are listed after normal findings, excluded from counts and score, and always asked", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        const merge = output.slice(output.indexOf("### Merge findings"), output.indexOf("### Compute quality score"));
        expect(merge).toContain("apply this review's Suppressions before accepting findings from sequential or parallel checks");
        expect(merge).toContain("Use the accepted-shortcut rule and the current decision evidence for simplification suggestions.");
        expect(output).toContain("simplification suggestions last, each labeled [ADVISORY] in place of the severity");
        expect(merge).toContain("Exclude advisory suggestions and `review-integrity` failures from N, X, Y and the quality score.");
        expect(output).toContain("from THIS checklist round's merged non-advisory findings ONLY");
        expect(merge).toContain("sum only the `lines_removable` values from suggestions shown in the report after suppressions and confidence filtering");
        expect(merge).toContain("If none of the displayed suggestions has an estimate, print neither line. Otherwise, print `net: -N lines possible`.");
        expect(output).toContain("simplification succeeded with only `NO FINDINGS` → print `Simplification: lean already — nothing to cut.`");
        expect(output).toContain("simplification not selected, or failed (including a review-integrity failure) → print neither line.");
        expect(output).toContain("except simplification suggestions, which are always ASK: even a mechanical one waits for the user's decision");
        expect(output).toContain("an unanswered one stays undecided and is never recorded as fixed or skipped.");
    });

    test("merges the same issue at the same location and boosts only cross-checklist confirmations", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("Merge reports of the same issue at the same location in this review into one, keeping the highest confidence.");
        expect(output).toContain("When the merged finding came from 2+ different checklists, tag **MULTI-CHECKLIST CONFIRMED ({checklist names})** and add 1 to its confidence (cap 10).");
        expect(output).toContain("without a quote of the motivating source lines, an unverified finding stays at confidence 4 in the appendix even after the multi-checklist +1.");
        expect(output).toContain("the same issue, location and confidence rules as in the domain round");
    });

    test("normal findings use the fixed fields, omit test_stub for design-only findings, and non-JSON lines are skipped", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("Required fields: severity, confidence, path, category, summary, checklist. Optional: line, fix, evidence, test_stub.");
        expect(output).toContain("OMIT the `test_stub` field entirely for architectural or design-only findings");
        expect(output).toContain("Record zero findings only when the checklist succeeded and its entire response is `NO FINDINGS`.");
        expect(output).toContain("Otherwise, keep the valid JSON findings and skip non-JSON lines. If there are no valid findings, report any diagnostic and record the checklist as an error.");
    });

    test.each([["", "base"], ["root", ""]])("the target reader rejects missing input (%s, %s)", (REPO_ROOT, DIFF_BASE) => {
        const output = genReviewParallelChecklists("review");
        const reader = output.match(/```bash\n(set -o pipefail\n[\s\S]*?)```/)![1]!;
        const result = spawnSync("bash", ["-c", reader], {env: {REPO_ROOT, DIFF_BASE}, encoding: "utf8"});
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("REVIEW_DIFF_UNRESOLVABLE\n");
        expect(result.stderr).toBe("REPO_ROOT and DIFF_BASE must both be nonempty\n");
    });

    test("the target reader returns the failed command's status and diagnostic", () => {
        const output = genReviewParallelChecklists("review");
        const reader = output.match(/```bash\n(set -o pipefail\n[\s\S]*?)```/)![1]!;
        const result = spawnSync("bash", ["-c", `git() { echo 'fixture: diff failed' >&2; return 7; }\n${reader}`], {
            env: {...process.env, REPO_ROOT: tmpdir(), DIFF_BASE: "fixture-base"}, encoding: "utf8",
        });
        expect(result.status).toBe(7);
        expect(result.stderr.trim()).toBe("fixture: diff failed");
        expect(result.stdout.trim()).toBe("REVIEW_DIFF_UNRESOLVABLE");
    });

    test("a checklist that returns only the review-integrity failure is recorded as an error", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("A checklist that returned the one-line review-integrity failure also did not complete: keep that CRITICAL finding in the report and record the checklist as `{dispatched:false, reason:\"error\"}`.");
        expect(output).toContain("or returned only the review-integrity failure, so it produced no review result");
    });

    test("keeps an unreadable required target out of ordinary fix or skip decisions", () => {
        const output = genReviewParallelChecklists("ship");
        expect(output).toContain("Review cannot approve and Ship stops when the required target is unreadable.");
        expect(output).toContain("Do not offer a fix or skip for that integrity failure.");
    });

    test("a material read error skips only the affected checklist", () => {
        const output = genReviewParallelChecklists("review");
        const domain = output.slice(output.indexOf("### Run LOADed checklists"), output.indexOf("For each checklist selected for parallel dispatch"));
        const gap = output.slice(output.indexOf("### Gap sweep"), output.indexOf("### Record hit rates"));
        expect(domain).toContain('report the read error and record that checklist as `{dispatched:false, reason:"error"}`');
        expect(domain).toContain("Skip it and continue with the remaining checklists.");
        const sequential = output.slice(output.indexOf("any that were force-flagged on run"), output.indexOf("launch all selected checklist reviewers"));
        expect(sequential).toContain("Use the tracked patch from DIFF_BASE in REPO_ROOT and the full contents of untracked files");
        expect(sequential).toContain("report the same CRITICAL `review-integrity` finding and mark each affected check as `error`");
        expect(sequential).toContain("Use the matching result format below: one JSON object per finding or suggestion, or just `NO FINDINGS` if the check succeeds with none.");
        expect(sequential).toContain("Use the material-read error rule above and send completed results through the same merge and ledger.");
        expect(gap).toContain("If the checklist read fails, return the read error instead of findings.");
        expect(output).toContain("Include the gap sweep when it activates, even if its checklist could not be read.");
    });

    test("the parent queries domain learnings before parallel dispatch", () => {
        const output = genReviewParallelChecklists("review");
        const query = output.indexOf('parax-learning.ts" search');
        expect(query).toBeGreaterThan(-1);
        expect(query).toBeLessThan(output.indexOf("launch all selected checklist reviewers"));
        expect(output.slice(output.indexOf("Each subagent's prompt:"))).toContain("Domain learnings: {valid records supplied by the parent, if any}");
        expect(output).toContain("If none are found, continue silently.");
        expect(output).toContain("report the actual error, discard the partial output, and dispatch the checklist without learnings.");
    });

    test("shows findings by the five confidence tiers", () => {
        expect(genReviewParallelChecklists("review").replace(/\s+/g, " ")).toContain("9-10 and 7-8 show normally, 5-6 show with a caveat, 3-4 go to the appendix only, and 1-2 are reported only when the severity would be P0.");
    });

    test("the gap sweep receives suggestions with their attribute and a failed sweep is recorded as an error", () => {
        const output = genReviewParallelChecklists("review").replace(/\s+/g, " ");
        expect(output).toContain("**Activation:** Both `REPO_ROOT` and `DIFF_BASE` must be nonempty. Run the sweep once if `diffLines > 200`, any checklist produced a CRITICAL finding, or `baseState` is `unresolvable` because the line count failed.");
        expect(output).toContain("Gap sweep did NOT trigger → omit it from the object entirely (not applicable, not a skip).");
        const prompt = output.slice(output.indexOf('Prompt: "', output.indexOf("### Gap sweep")));
        expect(prompt).toContain("{merged normal findings and simplification suggestions, with any advisory attributes preserved}");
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
    try {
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
        run(["git", "init", "-q", "-b", "release(qa)"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"--counter;\n".repeat(count / 2)}`);
        run(["git", "add", "counter.ts"]);
        run(["git", "commit", "-qm", "seed"]);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"++counter;\n".repeat(count / 2)}`);
        const output = genReviewParallelChecklists("review");
        const block = output.match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        run(["git", "config", "color.ui", "always"]);
        mkdirSync(join(repo, "src"));
        symlinkSync("counter.ts", join(repo, "counter-link"));
        env.BASE_BRANCH = "release(qa)";
        delete env.DIFF_BASE;
        env.PARAX_ROOT = join(import.meta.dir, "..");
        const script = `cd src && ${block!}`;
        expect(run(["git", "diff", "--numstat", "HEAD"]).trim())
            .toBe(`${count / 2}\t${count / 2}\tcounter.ts`);
        const result = run(["bash", "-c", script]);
        const gitRoot = run(["git", "rev-parse", "--show-toplevel"]).trim();
        expect(result).toContain(`REPO_ROOT: ${gitRoot}\nDIFF_BASE: ${run(["git", "rev-parse", "HEAD"]).trim()}`);
        expect(result).toContain(`baseState: worktree-only | diffLines: ${count + 1}`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test("uses the reported base for scope and size and keeps an empty base unresolved", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-diff-scale-unresolvable-"));
    try {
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
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "counter.ts"), "let counter = 0;\n");
        run(["git", "add", "counter.ts"]);
        run(["git", "commit", "-qm", "seed"]);
        const block = genReviewParallelChecklists("review").match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        env.BASE_BRANCH = "missing-base";
        delete env.DIFF_BASE;
        env.PARAX_ROOT = join(import.meta.dir, "..");
        const script = block!;
        expect(run(["bash", "-c", script])).toContain("baseState: unresolvable | diffLines: 0");
        env.DIFF_BASE = run(["git", "rev-parse", "HEAD"]).trim();
        expect(run(["bash", "-c", script])).toContain(`DIFF_BASE: ${env.DIFF_BASE}\nbaseState: no-diff | diffLines: 0`);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"++counter;\n".repeat(50)}`);
        const selected = run(["bash", "-c", script]);
        expect(selected).toContain("baseState: worktree-only | diffLines: 50");
        expect(selected).toContain("SCOPE_BACKEND=true");
        const countFailure = spawnSync("bash", ["-c", `awk() { echo 'fixture: line total failed' >&2; return 7; }\n${script}`], {
            cwd: repo, env, encoding: "utf8",
        });
        expect(countFailure.status).toBe(0);
        expect(countFailure.stderr).toContain("fixture: line total failed");
        expect(countFailure.stdout).toContain(`REPO_ROOT: ${repo}\nDIFF_BASE: ${env.DIFF_BASE}\nbaseState: unresolvable | diffLines: 0`);
        env.DIFF_BASE = "";
        env.BASE_BRANCH = "main";
        const unresolved = run(["bash", "-c", script]);
        expect(unresolved).toContain("DIFF_BASE: \nbaseState: unresolvable | diffLines: 0");
        expect(unresolved).not.toContain("SCOPE_");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});


test("a failed scope probe discards partial signals and keeps the known diff size", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-checklist-scope-"));
    try {
        mkdirSync(join(root, "bin"));
        writeFileSync(join(root, "bin/parax-diff-scope.ts"), [
            'console.log("SCOPE_API=true");',
            'console.error("fixture: scope probe failed");',
            "process.exit(7);",
        ].join("\n"));
        const output = genReviewParallelChecklists("review");
        const block = output.match(/```bash\n([\s\S]*?)```/)![1]!;
        const git = `git() {
  case "$1 $2" in
    'rev-parse --show-toplevel') pwd ;;
    'rev-parse HEAD') echo fixture-base ;;
    'diff --no-color') printf '100\\t1\\tchanges.txt\\n' ;;
    'ls-files --others') return 0 ;;
    *) return 2 ;;
  esac
}`;
        const result = spawnSync("bash", ["-c", `${git}\n${block}`], {
            cwd: root, env: {PATH: process.env.PATH, HOME: root, TMPDIR: root, PARAX_ROOT: root, DIFF_BASE: "fixture-base"}, encoding: "utf8",
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toContain("fixture: scope probe failed");
        expect(result.stderr).toContain("Scope signals unavailable for this round.");
        expect(result.stdout).not.toContain("SCOPE_");
        expect(result.stdout).toContain("baseState: worktree-only | diffLines: 101");
        expect(output).toContain("If the scope command failed, do not use partial signals or treat them as false. Keep the always-on, size-based, and forced selections under the rules above; scope-based selection uses only known signals.");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test("detects the Bun test runner from the test script rather than the lockfile", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-checklist-runner-"));
    try {
        const text = genReviewParallelChecklists("review");
        const detection = text.slice(text.indexOf('TEST_FW=""'), text.indexOf("# Scope detection"));
        writeFileSync(join(root, "bun.lock"), "");
        writeFileSync(join(root, "vitest.config.ts"), "");
        for (const [command, usesBun] of [
            ["vitest run", false],
            ["bun test", true],
            ["bun test>test.log", true],
            ["bun run skill:check && bun test", true],
            ["bun run prepare\nbun test", true],
            ["CI=1 bun test", true],
            ["bun run prepare && (bun test --coverage)", true],
            ["NODE_OPTIONS=--require\\ ./setup.cjs bun test", true],
            ['RUNNER="bun test" vitest run', false],
            ["vitest run # CI uses Vitest; bun test is for local experiments", false],
        ] as const) {
            writeFileSync(join(root, "package.json"), JSON.stringify({scripts: {test: command, other: "bun test"}}));
            const result = spawnSync("bash", ["-c", detection], {cwd: root, encoding: "utf8"});
            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout.trim().split(/\s+/).includes("bun")).toBe(usesBun);
        }
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

for (const consumer of ["review", "ship"]) {
    test.each(["scope", "stats", "learning"])(`${consumer} preserves %s arguments with a spaced installation path`, (kind) => {
        const root = mkdtempSync(join(tmpdir(), "parax-checklist-paths-"));
        try {
            const output = genReviewParallelChecklists(consumer);
            const commands = [...output.matchAll(/bun "\$\{PARAX_ROOT\}\/bin\/parax-(?:diff-scope|checklist-stats|learning)\.ts"[^\n`)]*/g)].map((match) => match[0]);
            expect(commands).toHaveLength(3);
            const index = kind === "scope" ? 0 : kind === "stats" ? 1 : 2;
            const command = commands[index]!;
            const script = ["parax-diff-scope.ts", "parax-checklist-stats.ts", "parax-learning.ts"][index]!;
            const args = kind === "scope" ? ["fixture-base"] : kind === "stats" ? []
                : ["search", "--type", "pitfall", "--query", "<checklist-name>", "--limit", "5"];
            for (const name of ["runtime", "runtime with spaces"]) {
                const runtime = join(root, name);
                mkdirSync(join(runtime, "bin"), {recursive: true});
                writeFileSync(join(runtime, "bin", script), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text()}));\n");
                const result = spawnSync("bash", ["-c", command], {
                    cwd: root,
                    env: {...process.env, HOME: root, BASE_BRANCH: "main", DIFF_BASE: "fixture-base", PARAX_ROOT: runtime},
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
                '  rev-parse) if [ \"$2\" = --show-toplevel ]; then pwd; else echo fixture-base; fi ;;',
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
            const result = spawnSync("bash", ["-c", block!], {
                cwd: root,
                env: {...process.env, HOME: root, DIFF_BASE: "fixture-base", PARAX_ROOT: runtime, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`, INVENTORY_MODE: mode},
                input: "",
                encoding: "utf8",
                timeout: 10000,
            });
            expect(result.status, result.stderr).toBe(0);
            expect(result.stderr).toContain("fixture inventory failure");
            expect(result.stdout).toContain(`REPO_ROOT: ${root}\nDIFF_BASE: fixture-base\nbaseState: unresolvable | diffLines: 0`);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
}
