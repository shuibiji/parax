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
    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review", "codex"])("%s preserves the independent CASE link and terminal report", (skill) => {
        const output = genPlanFileReviewReport(skill);
        expect(output).toContain("Plan Case Review");
        expect(output).toContain("actual filename");
        expect(output).toContain("Findings");
        expect(output).not.toContain("preserves an optional terminal");
        expect(output).not.toContain("places the review report immediately before it");
    });


    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s consumes the generated report without a second ledger read", (skill) => {
        const output = genPlanFileReviewReport(skill);
        expect(output).toContain("REVIEW_OUTPUT.reportPath");
        expect(output).toContain("Do not read the Ledger again");
        expect(output).toContain('`phase:"plan-review"` or `phase:"plan-eng-review"`');
        const prepare = output.indexOf("parax-plan.ts prepare-revision");
        const replace = output.indexOf("parax-plan.ts replace-review-report");
        const publish = output.indexOf("parax-plan.ts publish-revision");
        const read = output.indexOf("parax-plan.ts read-published");
        const cleanup = output.indexOf("rm -f");
        expect(prepare).toBeGreaterThan(-1);
        expect(replace).toBeGreaterThan(prepare);
        expect(publish).toBeGreaterThan(replace);
        expect(read).toBeGreaterThan(publish);
        expect(cleanup).toBeGreaterThan(read);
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
        expect(output).toContain("skip this section silently");
        expect(output).toContain("Never delete, append, or reorder");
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
    test("omitted caller keeps the generic report branch", () => {
        expect(genPlanFileReviewReport()).toBe(genPlanFileReviewReport("codex"));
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
        const output = JSON.parse(run(["bun", cli, "render-report", plan]));
        expect(output.dashboard).toContain("clean (via /autoplan)");
        const report = readFileSync(output.reportPath, "utf8");
        expect(report).toContain("| Plan Design Review | /parax:plan-design-review | UI and UX gaps | 1 | clean | 2 issues |");
        expect(report).not.toContain("undefined");
        expect(genPlanFileReviewReport("codex")).toContain('`via:"autoplan"`');
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
