/**
 * @fileoverview 验证计划报告字段和修订发布顺序
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";

describe("gen-plan-file-review-report", () => {
    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s consumes the generated report without a second ledger read", (skill) => {
        const output = genPlanFileReviewReport(skill);
        expect(output).toContain("REVIEW_OUTPUT.reportPath");
        expect(output).toContain("Do not read the Ledger again");
        expect(output).toContain('`phase:"plan-review"` or `phase:"plan-eng-review"`');
        expect(output.replace(/\s+/g, " ")).toContain("keeps the exact independent CASE file link in its Findings cell, labeled with its actual filename");
        expect(output).toContain("unique terminal `## PARAX REVIEW REPORT`");
        const prepare = output.indexOf('parax-plan.ts" prepare-revision');
        const replace = output.indexOf('parax-plan.ts" replace-review-report');
        const publish = output.indexOf('parax-plan.ts" publish-revision');
        const read = output.indexOf('parax-plan.ts" read-published');
        const cleanup = output.indexOf("rm -f");
        expect(prepare).toBeGreaterThan(-1);
        expect(replace).toBeGreaterThan(prepare);
        expect(publish).toBeGreaterThan(replace);
        expect(read).toBeGreaterThan(publish);
        expect(cleanup).toBeGreaterThan(read);
    });
    test("generic report rows count fresh scoped runs and use the latest results", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain("For each row, first apply the Plan or branch scope described below and discard records older than seven days. Set Runs to the number of remaining records and take Status and Findings from the latest remaining record of that type. Use those selected results for VERDICT; a row with no remaining records is not run.");
    });
    test("generic reporting omits the CASE link when both the file and reference are absent", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain("If both the file and its reference are absent, omit the link.");
    });
    test("generic reporting reads existing CASE files and reports reference or read errors", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain("Read an existing CASE before including its link. Report a mismatched reference, a missing referenced file, or an actual read failure. Leave the Plan unchanged rather than dropping the reference or choosing another CASE.");
        expect(output).toContain("Use the selected `PLAN_SNAPSHOT.body` to check the existing report reference");
        expect(output).toContain("preserve or regenerate the ordinary Markdown link to its actual absolute path");
        expect(output).toContain("Display the actual filename as the link text.");
    });
    test("generic verdict selects clean ledger records", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain('list reviews whose latest selected record has `status:"clean"`');
    });
    test("generic report table is enclosed in a Markdown code fence", () => {
        const output = genPlanFileReviewReport("codex");
        expect(output).toMatch(/\n```markdown\n## PARAX REVIEW REPORT\n\n(?:\|[^\n]+\|\n)+```\n/);
    });
    test("generic reporting uses standalone PDR scores and decisions", () => {
        const output = genPlanFileReviewReport("codex");
        const pdr = output.split("- **plan-design-review**:")[1]!.split("- **plan-eng-review**:")[0]!;
        for (const field of ["initial_score", "overall_score", "unresolved", "decisions_made", "commit"]) {
            expect(pdr).toContain(field);
        }
        for (const field of ["visual_status", "design_review_run_id", "approved_mockup_run_ids"]) {
            expect(pdr).not.toContain(field);
        }
        expect(output.replace(/\s+/g, " ")).toContain("If no Plan was selected or the user requested read-only output, skip this section silently.");
        expect(output).toContain("Never delete, append, or reorder");
    });
    test("generic reporting shows Plan Review scope counts, or mode and critical gaps without scope changes", () => {
        const output = genPlanFileReviewReport("codex");
        const planReview = output.split("- **plan-review**:")[1]!.split("- **plan-design-review**:")[0]!;
        expect(planReview).toContain('If `scope_proposed` is positive: "{scope_proposed} proposals, {scope_accepted} accepted, {scope_deferred} deferred"');
        expect(planReview).toContain('If `scope_proposed` is zero: "mode: {mode}, {critical_gaps} critical gaps"');
    });
    test("generic reporting preserves the distinct Autoplan design schema", () => {
        const output = genPlanFileReviewReport("codex");
        const pdr = output.split("- **plan-design-review**:")[1]!.split("- **plan-eng-review**:")[0]!;
        expect(pdr).toContain('`via:"autoplan"`');
        expect(pdr).toContain('"{issues_found} issues, {unresolved} unresolved"');
        expect(pdr).toContain("Do not invent scores or decision counts for Autoplan records");
        expect(output).toContain("use the matching standalone or Autoplan field set above");
        expect(output).toContain("<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md");
        expect(output).toContain("Replace only the trailing Plan artifact type");
        expect(output).toContain("not occurrences in the user or branch name");
        expect(output).not.toContain("cases/<plan-stem>/CASE.md");
    });
    test.each(["plan-review", "codex"])("%s recovers only unfinished publication work", (skill) => {
        const output = genPlanFileReviewReport(skill).replace(/\s+/g, " ");
        expect(output).toContain("If publication never started, say that this attempt did not publish and skip the readback.");
        expect(output).toContain("If the writer succeeded but the final read failed, report both results.");
        expect(output).toContain('read-published "$PLAN_FILE"` and compare the terminal report in its `body` with this run\'s report input.');
        expect(output).toContain("If the expected report is in place, retain that snapshot as `REPORT_PLAN_SNAPSHOT` and finish normal cleanup without another write.");
        expect(output).toContain("If the recovery read fails, report its diagnostic too.");
        expect(output).toContain("Only after confirming that publication did not take place and resolving the cause may you finish the unfinished steps, at most once.");
        expect(output).toContain("If that attempt fails, apply the same outcome rules and make no further write.");
    });

    test.each(["plan-review", "codex"])("%s keeps a verified publication when report cleanup fails", (skill) => {
        const block = [...genPlanFileReviewReport(skill).matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!).find((value) => value.includes("publish-revision"))!;
        const child = spawnSync("bash", ["-c", `bun() {
    if [ "$2" = read-published ]; then
        echo snapshot
    fi
}
rm() {
    echo 'fixture cleanup failure' >&2
    return 17
}
${block}`], {
            encoding: "utf8",
            env: {...process.env, PARAX_ROOT: "/fixture", PLAN_FILE: "/plan", PLAN_TEMP: "/stage", REPORT_TEMP: "/body", REPORT_PLAN_TEMP: "/stage", REVIEW_REPORT_TEMP: "/body"},
        });
        expect(child.status, child.stderr).toBe(0);
        expect(child.stdout).toContain("snapshot");
        expect(child.stderr).toContain("fixture cleanup failure");
        expect(child.stderr).toContain("Report published; temporary file cleanup failed: /body");
    });

    test("both versions carry this branch's Codex row", () => {
        expect(genPlanFileReviewReport("plan-review").replace(/\s+/g, " ")).toContain("Plan Case Review, and Codex Review rows. The Codex Review row uses this branch's `codex-review` records, which carry no Plan, and says it is this branch's result.");
        expect(genPlanFileReviewReport("plan-review")).toContain("CODEX summary");
        expect(genPlanFileReviewReport("codex").replace(/\s+/g, " ")).toContain("and say in the row that it is this branch's result.");
        expect(genPlanFileReviewReport("codex")).toContain("Render the `gate` field (pass | fail | advisory) in the Status column.");
    });

    test("planning version takes CROSS-MODEL from the line passed to render-report", () => {
        expect(genPlanFileReviewReport("plan-eng-review").replace(/\s+/g, " ")).toContain("The CROSS-MODEL line appears only when the Review Status step passed a one-line overlap analysis to render-report; TypeScript places it before VERDICT.");
        expect(genPlanFileReviewReport("codex")).toContain("- **CROSS-MODEL:** (only if both Claude and Codex reviews exist and this session shows their findings) — overlap analysis");
    });

    test("planning version ends with this review's open items and the other reviews' unresolved count", () => {
        expect(genPlanFileReviewReport("plan-review").replace(/\s+/g, " ")).toContain("the final unresolved-decisions status: the unbolded `NO UNRESOLVED DECISIONS`, or a `**UNRESOLVED DECISIONS:**` block with one bullet per open item the Review Status step passed for this review, followed by `+ N unresolved from prior reviews` when the other review types' latest fresh records still leave N > 0 unresolved.");
    });

    test("both versions require an engineering review only when it is not clean and not skipped globally", () => {
        expect(genPlanFileReviewReport("plan-eng-review").replace(/\s+/g, " ")).toContain("It appends `eng review required` when Eng Review is not clean and not skipped globally.");
        const generic = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(generic).toContain("If the latest Eng Review is clean, no configuration lookup is needed.");
        expect(generic).toContain('get skip_eng_review`. Append "eng review required" unless the successful result is `true`.');
        expect(generic).toContain("If the lookup fails, report its error, keep the verified rows, and leave the Plan unchanged until the verdict can be completed.");
    });
});


test("Autoplan design records round trip without standalone score fields", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-report-schema-"));
    const repo = join(root, "repo");
    const home = join(root, "home");
    const runtime = join(import.meta.dir, "..");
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
     * 运行隔离命令并检查真实退出码
     * @param args 完整命令参数
     * @param input 标准输入
     */
    const run = (args: string[], input = ""): string => {
        const result = spawnSync(args[0]!, args.slice(1), {cwd: repo, env, input, encoding: "utf8"});
        expect(result.status, result.stderr).toBe(0);
        return result.stdout;
    };
    try {
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        run(["git", "commit", "-qm", "seed", "--allow-empty"]);
        const slug = run(["bun", join(runtime, "bin/parax-slug.ts")]).trim();
        const project = join(home, ".parax", "projects", slug);
        mkdirSync(project, {recursive: true});
        const plan = join(project, "fixture--main-plan-20261005-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild the selected behavior.\n");
        const cli = join(runtime, "bin/parax-review-log.ts");
        run(["bun", cli, "write"], JSON.stringify({
            type: "plan-design-review", status: "clean", plan: basename(plan),
            unresolved: 0, issues_found: 2, visual_status: "pass", via: "autoplan",
        }));
        const records = JSON.parse(run(["bun", cli, "read"]).split("\n---HEAD---\n")[0]!);
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({via: "autoplan", issues_found: 2, unresolved: 0});
        for (const field of ["initial_score", "overall_score", "decisions_made"]) {
            expect(Object.hasOwn(records[0], field)).toBe(false);
        }
        const output = JSON.parse(run(["bun", cli, "render-report", plan, "--review", "plan-design-review", "--cross-model", ""]));
        expect(output.dashboard).toContain("clean (via /autoplan)");
        const report = readFileSync(output.reportPath, "utf8");
        expect(report).toContain("| Plan Design Review | /parax:plan-design-review | UI and UX gaps | 1 | clean | 2 issues |");
        expect(report).not.toContain("undefined");
        expect(genPlanFileReviewReport("codex")).toContain('`via:"autoplan"`');
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
