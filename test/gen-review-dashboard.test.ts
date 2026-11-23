/**
 * @fileoverview 验证规划展示与通用 Dashboard 的记录归属和准入
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";

describe("gen-review-dashboard", () => {
    test("generic CASE checks use the actual independent body and current visual targets", () => {
        const output = genReviewDashboard("ship");
        expect(output).toContain("<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md");
        expect(output).toContain("Replace only the trailing Plan artifact type");
        expect(output).toContain("not occurrences in the user or branch name");
        expect(output).not.toContain("cases/<plan-stem>/CASE.md");
        expect(output).toContain("Use an existing CASE even if the report does not link to it yet.");
        expect(output).toContain("both file and reference absent");
        expect(output).toContain("Validate the actual full body");
        expect(output).toContain("checkCaseShape");
        expect(output).toContain("checkCaseVisualTargets");
        expect(output).toContain("complete current snapshot's approved mockup paths");
        expect(output).toContain("use the strict `PLAN_SNAPSHOT` retained when that Plan was selected");
    });
    test("planning Case evidence is informational and does not expand outside aggregation", () => {
        const output = genReviewDashboard("plan-case-review");
        expect(output).toContain("it grants no Ship clearance");
        expect(output).toContain("Case outside results are excluded");
    });


    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s uses the shared report renderer", (skill) => {
        const output = genReviewDashboard(skill);
        expect(output).toContain(`render-report "$PLAN_FILE" --review ${skill} \\\n  --cross-model "\${CROSS_MODEL:-}" || exit $?`);
        expect(output.replace(/\s+/g, " ")).toContain("Pass each open decision verbatim as a separate single-line argument.");
        expect(output).toContain("the Dashboard does not show them");
        expect(output.replace(/\s+/g, " ")).toContain("If Claude and Codex both reviewed the Plan and both sets of findings are visible in this session, compare them and set `CROSS_MODEL` to one line describing the overlap or stating that there is none. Otherwise, leave it empty.");
        expect(output).toContain("the Dashboard does not show it");
        expect(output).toContain("Display `REVIEW_OUTPUT.dashboard` verbatim");
        expect(output).toContain("A failure stops both outputs");
        expect(output).toContain('`phase:"plan-review"` or `phase:"plan-eng-review"`');
        expect(output.replace(/\s+/g, " ")).toContain("Both outputs come from one strict Ledger read and share the same fresh Plan-bound records; the Report also includes fresh branch-scoped Codex evidence.");
        expect(output.replace(/\s+/g, " ")).toContain("For the Dashboard, it keeps only records bound to this exact Plan");
    });
    test("planning output regenerates when the inputs change", () => {
        const output = genReviewDashboard("plan-review").replace(/\s+/g, " ");
        expect(output).toContain("If the inputs change, regenerate using the current exact Plan and review inputs.");
    });
    test("planning Dashboard describes both real design record shapes", () => {
        const output = genReviewDashboard("plan-review").replace(/\s+/g, " ");
        expect(output).toContain("Standalone Plan Design Review's Status cell shows its status, initial and final scores, unresolved count, and decisions made.");
        expect(output).toContain("Autoplan design records display their status and source without fabricated scores");
    });
    test("generic Outside Voice rows respect optional Plan ownership", () => {
        const output = genReviewDashboard("ship").replace(/\s+/g, " ");
        expect(output).toContain("Exclude rows bound to another Plan");
        expect(output).toContain("exclude all Plan-bound rows when no Plan is selected");
        expect(output).toContain("Rows without a `plan` field are branch-scoped; keep only those from the current branch.");
    });
    test("design evidence never grants clearance and malformed history stops", () => {
        const output = genReviewDashboard("design-review").replace(/\s+/g, " ");
        expect(output).toContain("None grants ship clearance");
        expect(output).toContain("Design, Case, Codex and Outside Voice records are displayed only; none of them grants or blocks clearance.");
        expect(output).toContain("returns a validated empty array when the optional ledger family is absent");
        expect(output).toContain("A non-zero exit means an existing ledger is malformed, ambiguous, or unreadable: STOP and report the concrete error.");
    });

    test("reads existing history scoped to the current Plan or this branch's unbound rows", () => {
        const output = genReviewDashboard("ship").replace(/\s+/g, " ");
        expect(output).toContain('For a standalone `review`, `plan: "none"` means the record is not bound to a Plan.');
        expect(output).toContain("with a current Plan, keep only records whose `plan` matches its basename");
        expect(output).toContain("Without a current Plan, keep only this branch's records without a Plan binding.");
        expect(output).toContain("If the most recent record for a type has a `via` field, append it to the status label in parentheses.");
    });

    test("generic table merges same-kind reviews and marks only Eng Review required", () => {
        const output = genReviewDashboard("ship").replace(/\s+/g, " ");
        const rows = [...genReviewDashboard("ship").matchAll(/^\| ([^|]+?)\s*\|\s*\d+\s*\|[^|]+\|[^|]+\|\s*(YES|no)\s*\|$/gm)];
        expect(rows.map((row) => [row[1]!.trim(), row[2]])).toEqual([
            ["Eng Review", "YES"], ["Plan Review", "no"], ["Design Review", "no"], ["Plan Case Review", "no"],
            ["Page Design Review", "no"], ["Adversarial", "no"], ["Outside Voice", "no"],
        ]);
        expect(output).toContain("For the Eng Review row, show whichever is more recent between `review` (diff-scoped code review) and `plan-eng-review` (plan-stage engineering review), and append \"(DIFF)\" or \"(PLAN)\"");
        expect(output).toContain("show whichever is more recent between `plan-design-review` (full Plan design review) and `design-review-lite` (code-level check), and append \"(FULL)\" or \"(LITE)\"");
        expect(output).toContain("For the Adversarial row, show whichever is more recent between `adversarial-review` and `codex-review`.");
        expect(output).toContain("Keep all scoped records from the last seven days for run counts and clearance. Select the latest only for display.");
    });

    test("clears on a clean engineering review within seven days or the global skip setting", () => {
        const output = genReviewDashboard("ship").replace(/\s+/g, " ");
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-config.ts" get skip_eng_review');
        expect(output).toContain("**CLEARED** — within 7 days, at least one scoped `review` or `plan-eng-review` record has `status: \"clean\"`, or `skip_eng_review` is `true` (show the engineering row as `SKIPPED (global)`).");
        expect(output).toContain("If the setting read fails, report the exit status and error and keep the ledger rows. A fresh clean engineering record still clears the review; otherwise leave the verdict unconfirmed.");
        expect(output).toContain("no scoped engineering record, all such records are older than seven days, or none of the fresh ones is clean.");
    });

    test("CASE results and commit distance never change the verdict", () => {
        const output = genReviewDashboard("ship").replace(/\s+/g, " ");
        expect(output).toContain("A Plan read failure or a CASE error is reported on its own; neither CASE evidence nor a CASE error changes the verdict.");
        expect(output).toContain("**Staleness notes** (shown after the table; they never change the verdict):");
        expect(output).toContain('If the returned HEAD is `unknown` or the count fails, display "Note: {type} review from {date} — commit distance unknown, may be stale." Do not fail, and keep every other row.');
    });
});


test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review", "read", "config"])("preserves %s command arguments with a spaced installation path", (kind) => {
    const root = mkdtempSync(join(tmpdir(), "parax-dashboard-paths-"));
    try {
        const planning = kind !== "read" && kind !== "config";
        const output = genReviewDashboard(planning ? kind : "ship");
        const commands = [...output.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
        expect(commands).toHaveLength(planning ? 1 : 2);
        const command = commands[kind === "config" ? 1 : 0]!;
        const plan = join(root, "selected plan.md");
        const comparison = "Both found the same issue.";
        const openItem = "Who's on call?";
        const itemArgument = planning ? output.match(/`(--unresolved "\$OPEN_ITEM")`/)?.[1] : undefined;
        const args = planning
            ? ["render-report", plan, "--review", kind, "--cross-model", comparison, "--unresolved", openItem]
            : kind === "read" ? ["read"] : ["get", "skip_eng_review"];
        for (const name of ["runtime", "runtime with spaces"]) {
            const runtime = join(root, name);
            mkdirSync(join(runtime, "bin"), {recursive: true});
            const script = kind === "config" ? "parax-config.ts" : "parax-review-log.ts";
            writeFileSync(join(runtime, "bin", script), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text()}));\n");
            const result = spawnSync("bash", ["-c", itemArgument ? command.replace(" || exit $?", ` ${itemArgument} || exit $?`) : command], {
                cwd: root,
                env: {...process.env, HOME: root, PARAX_ROOT: runtime, PLAN_FILE: plan, CROSS_MODEL: comparison, OPEN_ITEM: openItem},
                input: "",
                encoding: "utf8",
                timeout: 10000,
            });
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual({args, input: ""});
        }
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
