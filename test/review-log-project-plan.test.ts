/**
 * @fileoverview 验证评审台账按项目计划和当前分支筛选记录
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";

const ROOT = join(import.meta.dir, "..");
const CONFIG_CLI = join(ROOT, "bin", "parax-config.ts");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const REVIEW_LOG = join(ROOT, "bin", "parax-review-log.ts");
const SLUG = join(ROOT, "bin", "parax-slug.ts");
const dirs: string[] = [];

/**
 * 在指定仓库和 HOME 中运行子进程
 * @param cwd 工作目录
 * @param home 隔离 HOME
 * @param args 命令参数
 * @param input 标准输入
 * @returns 子进程结果
 */
function run(cwd: string, home: string, args: string[], input = "") {
    return spawnSync(args[0]!, args.slice(1), {
        cwd,
        encoding: "utf8",
        input,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: join(home, ".parax"),
            TMPDIR: join(home, "tmp"),
        },
    });
}

/**
 * 生成看板和报告，只取其中的看板文字
 * @param repo 夹具仓库
 * @param home 隔离 HOME
 * @param plan Plan 路径
 * @returns 退出码、标准错误和看板文字
 */
function dashboardOf(repo: string, home: string, plan: string): {status: number | null; stderr: string; stdout: string} {
    const result = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
    return {
        status: result.status,
        stderr: result.stderr,
        stdout: result.status === 0 ? (JSON.parse(result.stdout) as {dashboard: string}).dashboard : "",
    };
}

/**
 * 读取命令输出中的固定键值
 * @param output 命令标准输出
 * @param key 固定字段名
 * @returns 字段值
 */
function outputValue(output: string, key: string): string {
    const prefix = `${key}=`;
    const line = output.split("\n").find((candidate) => candidate.startsWith(prefix));
    if (!line) {
        throw new Error(`missing ${key} in command output`);
    }
    return line.slice(prefix.length);
}

/**
 * 运行 Git 命令并断言成功
 * @param cwd 仓库路径
 * @param home 隔离 HOME
 * @param args Git 参数
 */
function git(cwd: string, home: string, ...args: string[]): void {
    const result = run(cwd, home, ["git", ...args]);
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 写入一条评审记录
 * @param cwd 仓库路径
 * @param home 隔离 HOME
 * @param record 评审记录
 */
function writeReview(cwd: string, home: string, record: Record<string, unknown>): void {
    const result = run(cwd, home, ["bun", REVIEW_LOG, "write"], JSON.stringify(record));
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 构建 standalone Plan Review 的严格批量语义输入
 * @param overrides 主评审字段覆盖值
 * @param outsideVoice 可选独立复核语义
 * @returns 主评审和可选独立复核输入
 */
function planReviewInput(
    overrides: Record<string, unknown> = {},
    outsideVoice: Record<string, unknown> | null = null,
): Record<string, unknown> {
    return {
        planReview: {
            unresolved: 0,
            critical_gaps: 0,
            issues_found: 3,
            mode: "HOLD_SCOPE",
            scope_proposed: 0,
            scope_accepted: 0,
            scope_deferred: 0,
            ...overrides,
        },
        outsideVoice,
    };
}

/**
 * 写入绑定正式计划的 standalone Plan Review 记录
 * @param cwd 仓库路径
 * @param home 隔离 HOME
 * @param plan 正式计划路径
 * @param input 主评审和可选独立复核输入
 * @returns 子进程结果
 */
function writePlanReview(
    cwd: string,
    home: string,
    plan: string,
    input: Record<string, unknown> = planReviewInput(),
) {
    return run(
        cwd,
        home,
        ["bun", REVIEW_LOG, "write-plan-review", plan],
        JSON.stringify(input),
    );
}

/**
 * 创建带提交和项目状态目录的仓库夹具
 * @returns 仓库、HOME 和项目路径
 */
function createRepoFixture(): {root: string; repo: string; home: string; project: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-project-review-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(join(home, "tmp"));
    git(repo, home, "init", "-q", "-b", "main");
    git(repo, home, "config", "user.name", "review fixture");
    git(repo, home, "config", "user.email", "review@fixture.test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, home, "add", "README.md");
    git(repo, home, "commit", "-qm", "seed");

    const slugResult = run(repo, home, ["bun", SLUG]);
    expect(slugResult.status, slugResult.stderr).toBe(0);
    const project = join(home, ".parax", "projects", slugResult.stdout.trim());
    mkdirSync(project, {recursive: true});
    return {root, repo, home, project};
}

/**
 * 读取当前项目和分支可见的评审记录
 * @param cwd 仓库路径
 * @param home 隔离 HOME
 * @returns 评审记录
 */
function readReviews(cwd: string, home: string): Array<Record<string, unknown>> {
    const result = run(cwd, home, ["bun", REVIEW_LOG, "read"]);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("standalone Plan Review records", () => {
    test("atomically binds the main review and optional outside voice to one Plan", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const input = planReviewInput({}, {
            source: "codex-only",
            findings: 2,
            consensus_confirmed: 0,
            consensus_disagree: 0,
        });

        const first = writePlanReview(repo, home, plan, input);
        expect(first.status, first.stderr).toBe(0);
        const ledger = join(project, "main-reviews.jsonl");
        const inode = statSync(ledger).ino;
        const repeated = writePlanReview(repo, home, plan, input);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(first.stdout);
        expect(statSync(ledger).ino).toBe(inode);

        const matching = readReviews(repo, home)
            .filter((record) => (
                record["type"] === "plan-review"
                || (
                    record["type"] === "outside-voice"
                    && record["phase"] === "plan-review"
                )
            ));
        expect(matching).toHaveLength(2);
        expect(Object.keys(matching[0]!)).toEqual([
            "type", "ts", "status", "commit", "plan", "unresolved",
            "critical_gaps", "issues_found", "mode", "scope_proposed",
            "scope_accepted", "scope_deferred",
        ]);
        expect(matching[0]).toMatchObject({
            type: "plan-review",
            status: "clean",
            plan: basename(plan),
            ...(input["planReview"] as Record<string, unknown>),
        });
        expect(Object.keys(matching[1]!)).toEqual([
            "type", "ts", "status", "commit", "plan", "phase", "source", "findings",
            "consensus_confirmed", "consensus_disagree",
        ]);
        expect(matching[1]).toMatchObject({
            type: "outside-voice",
            status: "issues_found",
            plan: basename(plan),
            phase: "plan-review",
            source: "codex-only",
            findings: 2,
            consensus_confirmed: 0,
            consensus_disagree: 0,
        });
        expect(matching.every((record) => !Object.hasOwn(record, "via"))).toBe(true);
    });

    test("derives issues_open status from unresolved decisions and critical gaps", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");

        const unresolved = writePlanReview(
            repo,
            home,
            plan,
            planReviewInput({unresolved: 1}),
        );
        expect(unresolved.status, unresolved.stderr).toBe(0);
        const critical = writePlanReview(
            repo,
            home,
            plan,
            planReviewInput({critical_gaps: 4}),
        );
        expect(critical.status, critical.stderr).toBe(0);

        expect(readReviews(repo, home).map((record) => record["status"]))
            .toEqual(["issues_open", "issues_open"]);
    });

    test("rejects incomplete or invalid semantic input before writing", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const planReview = planReviewInput()["planReview"] as Record<string, unknown>;
        const invalid = [
            planReviewInput({mode: "full"}),
            planReviewInput({unresolved: -1}),
            planReviewInput({scope_proposed: "0"}),
            planReviewInput({
                mode: "SELECTIVE_EXPANSION",
                scope_proposed: 1,
                scope_accepted: 1,
                scope_deferred: 1,
            }),
            planReviewInput({critical_gaps: -1, issues_found: 3}),
            planReviewInput({status: "clean"}),
            planReviewInput({unknown: 0}),
            {
                planReview: Object.fromEntries(
                    Object.entries(planReview).filter(([field]) => field !== "critical_gaps"),
                ),
                outsideVoice: null,
            },
            planReviewInput({scope_proposed: 1}),
            planReviewInput({}, {
                source: "subagent",
                findings: 1,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            }),
            planReviewInput({}, {
                source: "unavailable",
                findings: 0,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            }),
            planReviewInput({}, {
                source: "codex+subagent",
                findings: 1,
                consensus_disagree: 0,
            }),
            planReviewInput({}, {
                source: "codex+subagent",
                findings: 1,
                consensus_confirmed: 0,
            }),
            planReviewInput({}, {
                source: "codex-only",
                findings: 1,
                consensus_confirmed: 0,
                consensus_disagree: 0,
                extra: true,
            }),
            planReviewInput({}, {
                source: "codex+subagent",
                findings: -1,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            }),
            planReviewInput({}, {
                source: "subagent-only",
                findings: 1,
                consensus_confirmed: 1,
                consensus_disagree: 0,
            }),
            {...planReviewInput(), unknown: true},
            {planReview},
        ];

        for (const input of invalid) {
            const result = writePlanReview(repo, home, plan, input);
            expect(result.status, JSON.stringify(input)).toBe(1);
        }
        expect(readReviews(repo, home)).toEqual([]);
    });

    test("renders deterministic Dashboard and Review Report bytes from the strict Ledger", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);

        const firstDashboard = dashboardOf(repo, home, plan);
        const secondDashboard = dashboardOf(repo, home, plan);
        expect(firstDashboard.status, firstDashboard.stderr).toBe(0);
        expect(secondDashboard.stdout).toBe(firstDashboard.stdout);
        expect(firstDashboard.stdout).toContain("| Review | Runs | Last Run | Status | Commit Drift |");
        expect(firstDashboard.stdout).toContain("| Plan Review | 1 |");
        expect(firstDashboard.stdout).toContain("| Mode | HOLD_SCOPE |");
        expect(firstDashboard.stdout).toContain("| Skip Eng Review | false |");

        const report = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(report.status, report.stderr).toBe(0);
        const rendered = JSON.parse(report.stdout);
        expect(Object.keys(rendered)).toEqual(["dashboard", "reportPath"]);
        expect(rendered.dashboard).toBe(firstDashboard.stdout);
        const reportPath = rendered.reportPath;
        const body = readFileSync(reportPath, "utf8");
        expect(statSync(reportPath).mode & 0o777).toBe(0o600);
        expect(body).toContain(
            "| Review | Trigger | Why | Runs | Status | Findings |",
        );
        expect(body).toContain(
            "| Plan Review | /parax:plan-review | Scope and technical direction | 1 | clean | 3 issues · 0 critical gaps |",
        );
        expect(body).toContain(
            "| Outside Voice | automatic | Independent plan challenge | 0 | not run | — |",
        );
        expect(body).not.toContain("**OUTSIDE VOICE:**");
        expect(body).toContain("| Codex Review | /parax:codex review | Independent second opinion, this branch | 0 | not run | — |");
        expect(body).not.toContain("**CODEX:**");
        expect(body).not.toContain("**CROSS-MODEL:**");
        expect(body).toContain("**VERDICT:** Plan Review clean; eng review required");
        expect(body).toContain("**MODE:** HOLD_SCOPE");
        expect(body).toContain("**SCOPE:** proposed 0 · accepted 0 · deferred 0");
        expect(body.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
    });

    test("shows the effective skip_eng_review value without changing review status", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);

        const configured = run(repo, home, [
            "bun",
            CONFIG_CLI,
            "set",
            "skip_eng_review",
            "true",
        ]);
        expect(configured.status, configured.stderr).toBe(0);

        const dashboard = dashboardOf(repo, home, plan);
        expect(dashboard.status, dashboard.stderr).toBe(0);
        expect(dashboard.stdout).toContain("| Skip Eng Review | true |");
        expect(dashboard.stdout).toContain("| Plan Review | 1 |");
        expect(dashboard.stdout).toContain("| clean | current |");
    });

    test("shows the selected Outside Voice source without changing main issue counts", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const written = writePlanReview(
            repo,
            home,
            plan,
            planReviewInput({}, {
                source: "codex-only",
                findings: 2,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            }),
        );
        expect(written.status, written.stderr).toBe(0);

        const dashboard = dashboardOf(repo, home, plan);
        expect(dashboard.status, dashboard.stderr).toBe(0);
        expect(dashboard.stdout).toContain("| Outside Voice | 1 |");
        expect(dashboard.stdout).toContain(
            "issues_found (codex-only; 2 findings; 0 confirmed; 0 disagree)",
        );

        const report = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(report.status, report.stderr).toBe(0);
        const reportPath = JSON.parse(report.stdout).reportPath;
        const body = readFileSync(reportPath, "utf8");
        expect(body).toContain(
            "| Outside Voice | automatic | Independent plan challenge | 1 | issues_found | 2 findings · 0 confirmed · 0 disagree |",
        );
        expect(body).not.toContain("**OUTSIDE VOICE:**");
        expect(body).toContain("| Plan Review | /parax:plan-review | Scope and technical direction | 1 | clean | 3 issues · 0 critical gaps |");
    });

    test("shows this branch's Codex review in the report row and the CODEX line", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);
        git(repo, home, "checkout", "-qb", "other");
        writeReview(repo, home, {type: "codex-review", status: "clean", gate: "pass", findings: 7, findings_fixed: 7});
        git(repo, home, "checkout", "main");
        writeReview(repo, home, {type: "codex-review", status: "issues_found", gate: "fail", findings: 3, findings_fixed: 1});
        const report = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(report.status, report.stderr).toBe(0);
        const body = readFileSync(JSON.parse(report.stdout).reportPath, "utf8");
        expect(body).not.toContain("7 findings");
        expect(body).toContain("| Codex Review | /parax:codex review | Independent second opinion, this branch | 1 | issues_found | 3 findings · 1/3 fixed · gate fail |");
        expect(body).toContain("**CODEX:** this branch · gate fail · 3 findings · 1/3 fixed");
        expect(body.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
    });

    test("prints the supplied overlap analysis as the CROSS-MODEL line before VERDICT", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);
        writeReview(repo, home, {type: "codex-review", status: "issues_found", gate: "fail", findings: 3, findings_fixed: 1});
        const analysis = "Both flagged the cache gap; only Codex questioned the retry budget.";
        const report = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-eng-review", "--cross-model", analysis]);
        expect(report.status, report.stderr).toBe(0);
        const rendered = JSON.parse(report.stdout);
        const body = readFileSync(rendered.reportPath, "utf8");
        expect(body).toContain(`**CODEX:** this branch · gate fail · 3 findings · 1/3 fixed\n\n**CROSS-MODEL:** ${analysis}\n\n**VERDICT:**`);
        expect(body.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
        expect(rendered.dashboard).not.toContain(analysis);

        const empty = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-eng-review", "--cross-model", ""]);
        expect(empty.status, empty.stderr).toBe(0);
        expect(readFileSync(JSON.parse(empty.stdout).reportPath, "utf8")).not.toContain("**CROSS-MODEL:**");

        const multiline = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-eng-review", "--cross-model", "Both agree.\n## Injected"]);
        expect(multiline.status).not.toBe(0);
        expect(multiline.stderr).toContain("render-report --cross-model must be one line");
    });

    test("combines fresh requirement and engineering voices only for the selected Plan", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture--main-plan-20261005-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const engineeringVoice = {
            type: "outside-voice", status: "issues_found", plan: basename(plan),
            phase: "plan-eng-review", source: "codex-only", findings: 2,
            consensus_confirmed: 0, consensus_disagree: 0,
        };
        writeReview(repo, home, engineeringVoice);
        const ledger = join(project, "main-reviews.jsonl");
        const stale = JSON.parse(readFileSync(ledger, "utf8"));
        stale.ts = "2020-01-01T00:00:00.000Z";
        writeFileSync(ledger, `${JSON.stringify(stale)}\n`);
        const primary = writePlanReview(repo, home, plan, planReviewInput({}, {
            source: "subagent-only", findings: 1, consensus_confirmed: 0, consensus_disagree: 0,
        }));
        expect(primary.status, primary.stderr).toBe(0);
        writeReview(repo, home, engineeringVoice);
        writeReview(repo, home, {...engineeringVoice, plan: "other--main-plan-20261005-100000.md", findings: 99});
        writeReview(repo, home, {
            type: "outside-voice", phase: "plan-case", status: "clean",
            source: "unavailable", consensus_confirmed: 0, consensus_disagree: 0,
        });
        writeReview(repo, home, {
            type: "autoplan-voices", phase: "plan-eng-review", status: "clean", via: "autoplan",
            source: "codex+subagent", consensus_confirmed: 0, consensus_disagree: 0,
        });
        const result = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-eng-review", "--cross-model", ""]);
        expect(result.status, result.stderr).toBe(0);
        const rendered = JSON.parse(result.stdout);
        expect(rendered.dashboard).toContain("| Outside Voice | 2 |");
        expect(rendered.dashboard).toContain("issues_found (codex-only; 2 findings; 0 confirmed; 0 disagree)");
        const report = readFileSync(rendered.reportPath, "utf8");
        expect(report).toContain("| Outside Voice | automatic | Independent plan challenge | 2 | issues_found | 2 findings · 0 confirmed · 0 disagree |");
        expect(report).not.toContain("99 findings");
        expect(report).not.toContain("unavailable");
        expect(report).not.toContain("codex+subagent");
    });

    test("publishes the TypeScript Report last through a complete Plan revision, keeps the independent CASE, and reuses an exact rerun", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture--main-plan-20261010-100000.md");
        const casePath = join(project, "review-fixture--main-case-20261010-100000.md");
        const caseBody = [
            "### S1: Existing behavior",
            "Given an existing record",
            "When the user reads it",
            "Then the service returns HTTP 200",
            "",
        ].join("\n");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild the selected behavior.\n");
        writeFileSync(casePath, caseBody);
        expect(writePlanReview(repo, home, plan, planReviewInput({
            unresolved: 2,
            critical_gaps: 1,
            issues_found: 4,
            mode: "SELECTIVE_EXPANSION",
            scope_proposed: 3,
            scope_accepted: 2,
            scope_deferred: 1,
        })).status).toBe(0);

        let firstPublished = "";
        for (let attempt = 0; attempt < 2; attempt++) {
            const rendered = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", "", "--unresolved", "Pick the cache owner", "--unresolved", "Confirm the retry budget"]);
            expect(rendered.status, rendered.stderr).toBe(0);
            const reportPath = JSON.parse(rendered.stdout).reportPath;
            const prepared = run(repo, home, ["bun", PLAN_CLI, "prepare-revision", plan]);
            expect(prepared.status, prepared.stderr).toBe(0);
            const revision = outputValue(prepared.stdout, "PLAN_TEMP");
            const replaced = run(
                repo,
                home,
                ["bun", PLAN_CLI, "replace-review-report", revision, reportPath],
            );
            expect(replaced.status, replaced.stderr).toBe(0);
            const staged = run(repo, home, ["bun", PLAN_CLI, "read-revision", revision]);
            expect(staged.status, staged.stderr).toBe(0);
            const published = run(
                repo,
                home,
                ["bun", PLAN_CLI, "publish-revision", plan, revision],
            );
            expect(published.status, published.stderr).toBe(0);
            const readback = run(repo, home, ["bun", PLAN_CLI, "read-published", plan]);
            expect(readback.status, readback.stderr).toBe(0);
            const snapshot = JSON.parse(readback.stdout) as {
                body: string;
                planBase: {sections: {problemStatement: string}};
            };
            expect(snapshot.planBase.sections.problemStatement)
                .toBe("Build the selected behavior.");
            const headings = snapshot.body.match(/^## .+$/gm) ?? [];
            expect(headings.filter((heading) => heading === "## PARAX REVIEW REPORT")).toHaveLength(1);
            expect(headings.at(-1)).toBe("## PARAX REVIEW REPORT");
            expect(snapshot.body).not.toContain("## PARAX CASE REPORT");
            expect(snapshot.body).toContain(
                "| Plan Review | /parax:plan-review | Scope and technical direction | 1 | issues_open | 4 issues · 1 critical gaps |",
            );
            expect(snapshot.body).toContain(`[review-fixture--main-case-20261010-100000.md](<${casePath}>)`);
            expect(snapshot.body).toContain("**MODE:** SELECTIVE_EXPANSION");
            expect(snapshot.body).toContain(
                "**SCOPE:** proposed 3 · accepted 2 · deferred 1",
            );
            expect(snapshot.body.trimEnd().endsWith("**UNRESOLVED DECISIONS:**\n- Pick the cache owner\n- Confirm the retry budget")).toBe(true);
            expect(readFileSync(casePath, "utf8")).toBe(caseBody);
            if (attempt === 0) {
                firstPublished = snapshot.body;
            } else {
                expect(snapshot.body).toBe(firstPublished);
            }
        }

        expect(readReviews(repo, home).filter((record) => record["type"] === "plan-review"))
            .toHaveLength(1);
    });

    test("runs the generic report publication blocks from the prepared revision", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild the selected behavior.\n");
        const reportTemp = join(home, ".parax", "tmp", "generic-report.md");
        mkdirSync(join(home, ".parax", "tmp"), {recursive: true});
        writeFileSync(reportTemp, [
            "| Review | Trigger | Why | Runs | Status | Findings |",
            "|--------|---------|-----|------|--------|----------|",
            "| Codex Review | /parax:codex review | Independent second opinion, this branch | 0 | not run | — |",
            "",
            "**VERDICT:** No clean reviews; eng review required",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
        ].join("\n"));
        const blocks = [...genPlanFileReviewReport("codex").matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
        const prepare = blocks.find((block) => block.includes("prepare-revision"))!;
        const publish = blocks.find((block) => block.includes("publish-revision"))!;
        expect(prepare).not.toContain("publish-revision");
        const env = [`PLAN_FILE=${plan}`, `REPORT_TEMP=${reportTemp}`, `PARAX_ROOT=${ROOT}`];
        const prepared = run(repo, home, ["env", ...env, "bash", "-c", prepare]);
        expect(prepared.status, prepared.stderr).toBe(0);
        const planTemp = outputValue(prepared.stdout, "PLAN_TEMP");
        const published = run(repo, home, ["env", ...env, `PLAN_TEMP=${planTemp}`, "bash", "-c", publish]);
        expect(published.status, published.stderr).toBe(0);
        expect(published.stdout).toContain(`REVIEW_REPORT_PUBLISHED=${plan}`);
        const body = readFileSync(plan, "utf8");
        expect(body.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);
        expect(body.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
        expect(existsSync(reportTemp)).toBe(false);
    });

    test("runs the planning Review Status and report publication blocks as generated", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);
        const analysis = "Both flagged the cache gap.";
        const status = [...genReviewDashboard("plan-eng-review").matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!).find((block) => block.includes("render-report"))!;
        const rendered = run(repo, home, ["env", `PLAN_FILE=${plan}`, `CROSS_MODEL=${analysis}`, `PARAX_ROOT=${ROOT}`, "bash", "-c", status]);
        expect(rendered.status, rendered.stderr).toBe(0);
        const output = JSON.parse(rendered.stdout) as {dashboard: string; reportPath: string};
        expect(output.dashboard).not.toContain(analysis);
        expect(readFileSync(output.reportPath, "utf8")).toContain(`**CROSS-MODEL:** ${analysis}\n\n**VERDICT:**`);
        const blocks = [...genPlanFileReviewReport("plan-eng-review").matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
        const prepare = blocks.find((block) => block.includes("prepare-revision"))!;
        const publish = blocks.find((block) => block.includes("publish-revision"))!;
        const env = [`PLAN_FILE=${plan}`, `REVIEW_REPORT_TEMP=${output.reportPath}`, `PARAX_ROOT=${ROOT}`];
        const prepared = run(repo, home, ["env", ...env, "bash", "-c", prepare]);
        expect(prepared.status, prepared.stderr).toBe(0);
        expect(readFileSync(plan, "utf8")).not.toContain("## PARAX REVIEW REPORT");
        const published = run(repo, home, ["env", ...env, `REPORT_PLAN_TEMP=${outputValue(prepared.stdout, "PLAN_TEMP")}`, "bash", "-c", publish]);
        expect(published.status, published.stderr).toBe(0);
        const body = readFileSync(plan, "utf8");
        expect(body.match(/^## PARAX REVIEW REPORT$/gm)).toHaveLength(1);
        expect(body).toContain(`**CROSS-MODEL:** ${analysis}`);
        expect(body.trimEnd().endsWith("NO UNRESOLVED DECISIONS")).toBe(true);
        expect(existsSync(output.reportPath)).toBe(false);
    });

    test("reports commit drift and ignores records older than seven days", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);
        writeFileSync(join(repo, "changed.txt"), "changed\n");
        git(repo, home, "add", "changed.txt");
        git(repo, home, "commit", "-qm", "change after review");

        const drifted = dashboardOf(repo, home, plan);
        expect(drifted.status, drifted.stderr).toBe(0);
        expect(drifted.stdout).toContain("| Plan Review | 1 |");
        expect(drifted.stdout).toContain("| 1 commits |");

        const ledger = join(project, "main-reviews.jsonl");
        const record = JSON.parse(readFileSync(ledger, "utf8")) as Record<string, unknown>;
        record["ts"] = "2020-01-01T00:00:00.000Z";
        writeFileSync(ledger, `${JSON.stringify(record)}\n`);
        const stale = dashboardOf(repo, home, plan);
        expect(stale.status, stale.stderr).toBe(0);
        expect(stale.stdout).toContain("| Plan Review | 0 | — | not run | — |");
    });

    test("shows an unknown commit distance instead of failing when the review commit is gone", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);
        const ledger = join(project, "main-reviews.jsonl");
        const record = JSON.parse(readFileSync(ledger, "utf8")) as Record<string, unknown>;
        record["commit"] = "deadbee";
        writeFileSync(ledger, `${JSON.stringify(record)}\n`);

        const dashboard = dashboardOf(repo, home, plan);
        expect(dashboard.status, dashboard.stderr).toBe(0);
        expect(dashboard.stdout).toContain("| unknown, may be stale |");
    });

    test("lists this review's open items and counts only the other review types' unresolved decisions", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(
            repo,
            home,
            plan,
            planReviewInput({unresolved: 2}),
        ).status).toBe(0);

        /**
         * 按规划评审的调用形式生成看板和报告
         * @param review 当前评审
         * @param items 本次评审交入的未决项
         */
        const render = (review: string, items: string[]): {dashboard: string; report: string} => {
            const result = run(repo, home, [
                "bun", REVIEW_LOG, "render-report", plan, "--review", review, "--cross-model", "",
                ...items.flatMap((item) => ["--unresolved", item]),
            ]);
            expect(result.status, result.stderr).toBe(0);
            const output = JSON.parse(result.stdout) as {dashboard: string; reportPath: string};
            return {dashboard: output.dashboard, report: readFileSync(output.reportPath, "utf8").trimEnd()};
        };
        expect(render("plan-review", []).report).toEndWith("deferred 0\n\nNO UNRESOLVED DECISIONS");
        const current = render("plan-review", ["Pick the cache owner", "Confirm the retry budget"]);
        expect(current.report).toEndWith("deferred 0\n\n**UNRESOLVED DECISIONS:**\n- Pick the cache owner\n- Confirm the retry budget");
        expect(current.dashboard).not.toContain("Pick the cache owner");
        expect(render("plan-eng-review", []).report)
            .toEndWith("deferred 0\n\n**UNRESOLVED DECISIONS:**\n+ 2 unresolved from prior reviews");
        expect(render("plan-eng-review", ["Choose the queue", " "]).report)
            .toEndWith("deferred 0\n\n**UNRESOLVED DECISIONS:**\n- Choose the queue\n+ 2 unresolved from prior reviews");

        const multiline = run(repo, home, [
            "bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", "",
            "--unresolved", "Choose the queue\n## Injected",
        ]);
        expect(multiline.status).toBe(1);
        expect(multiline.stderr).toContain("render-report --unresolved must be one line");
        const unknown = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "ship", "--cross-model", ""]);
        expect(unknown.status).toBe(1);
        expect(unknown.stderr).toContain("render-report requires <plan.md>");
    });

    test("blocks Dashboard and Report when the Ledger is malformed", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        expect(writePlanReview(repo, home, plan).status).toBe(0);
        writeFileSync(join(project, "main-reviews.jsonl"), "not-json\n");

        const result = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("review ledger has invalid JSON");
        expect(result.stdout).toBe("");
    });
});

describe("project-plan review evidence", () => {
    test("follows a selected plan across a branch switch without importing branch-only rows", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-project-review-"));
        dirs.push(root);
        const repo = join(root, "repo");
        const home = join(root, "home");
        mkdirSync(repo);
        mkdirSync(home);
        mkdirSync(join(home, "tmp"));
        git(repo, home, "init", "-q", "-b", "main");
        git(repo, home, "config", "user.name", "review fixture");
        git(repo, home, "config", "user.email", "review@fixture.test");
        writeFileSync(join(repo, "README.md"), "fixture\n");
        git(repo, home, "add", "README.md");
        git(repo, home, "commit", "-qm", "seed");

        const slugResult = run(repo, home, ["bun", SLUG]);
        expect(slugResult.status, slugResult.stderr).toBe(0);
        const project = join(home, ".parax", "projects", slugResult.stdout.trim());
        mkdirSync(project, {recursive: true});
        const plan = "review-fixture-main-plan-20260820-100000.md";
        const planPath = join(project, plan);
        writeFileSync(planPath, "# Plan\n\n## Problem Statement\nBuild it.\n");

        const planReview = writePlanReview(repo, home, planPath, planReviewInput({}, {
            source: "subagent-only",
            findings: 1,
            consensus_confirmed: 0,
            consensus_disagree: 0,
        }));
        expect(planReview.status, planReview.stderr).toBe(0);
        writeReview(repo, home, {
            type: "plan-eng-review",
            plan,
            status: "clean",
            unresolved: 0,
            critical_gaps: 0,
            issues_found: 0,
            mode: "FULL_REVIEW",
        });
        writeReview(repo, home, {
            type: "outside-voice",
            status: "clean",
            source: "subagent-only",
            phase: "plan-eng-review",
            plan,
            findings: 0,
            consensus_confirmed: 0,
            consensus_disagree: 0,
        });

        writeReview(repo, home, {
            type: "outside-voice", phase: "plan-case", status: "clean",
            source: "unavailable", consensus_confirmed: 0, consensus_disagree: 0,
        });

        git(repo, home, "checkout", "-qb", "feature-auth");
        const read = run(repo, home, ["bun", REVIEW_LOG, "read"]);
        expect(read.status, read.stderr).toBe(0);
        const records = JSON.parse(read.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        expect(records.some((record) => record.type === "plan-review" && record.plan === plan))
            .toBe(true);
        expect(records.some((record) => (
            record.type === "outside-voice"
            && record.plan === plan
            && record.phase === "plan-review"
        ))).toBe(true);
        expect(records.some((record) => record.type === "plan-eng-review" && record.plan === plan))
            .toBe(true);
        expect(records.some((record) => (
            record.type === "outside-voice"
            && record.phase === "plan-eng-review"
            && record.plan === plan
        ))).toBe(true);
        expect(records.some((record) => record.phase === "plan-case")).toBe(false);
    });

    test("keeps full Design review Plan evidence separate from branch-only Design rows", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = "review-fixture-main-plan-20260820-100000.md";
        writeFileSync(join(project, plan), "# Plan\n\n## Problem Statement\nBuild it.\n");

        writeReview(repo, home, {
            type: "design-review",
            plan,
            status: "clean",
            visual_status: "PASS",
            mode: "full",
            audit_id: "plan-audit",
            report_path: "/audit/plan-report.md",
            issues_found: 0,
            issues_fixed: 0,
            unresolved: 0,
        });
        writeReview(repo, home, {
            type: "design-review",
            status: "issues_found",
            visual_status: "FAIL",
            mode: "full",
            audit_id: "standalone-audit",
            report_path: "/audit/standalone-report.md",
            issues_found: 1,
            issues_fixed: 0,
            unresolved: 1,
        });
        writeReview(repo, home, {
            type: "design-review-lite",
            status: "issues_found",
            frontend_files: 2,
            findings: 1,
            mechanical_issues: 0,
            unresolved_visual_recommendations: 1,
        });

        git(repo, home, "checkout", "-qb", "feature-auth");
        expect(readReviews(repo, home)).toEqual([
            expect.objectContaining({
                type: "design-review",
                plan,
                audit_id: "plan-audit",
                report_path: "/audit/plan-report.md",
            }),
        ]);

        writeReview(repo, home, {
            type: "design-review",
            status: "clean",
            visual_status: "PASS",
            mode: "full",
            audit_id: "feature-audit",
            report_path: "/audit/feature-report.md",
            issues_found: 0,
            issues_fixed: 0,
            unresolved: 0,
        });
        writeReview(repo, home, {
            type: "design-review-lite",
            status: "issues_found",
            frontend_files: 3,
            findings: 1,
            mechanical_issues: 1,
            unresolved_visual_recommendations: 0,
        });
        const featureRecords = readReviews(repo, home);
        expect(featureRecords).toHaveLength(3);
        expect(featureRecords).toEqual(expect.arrayContaining([
            expect.objectContaining({type: "design-review", plan, audit_id: "plan-audit"}),
            expect.objectContaining({type: "design-review", audit_id: "feature-audit"}),
            expect.objectContaining({type: "design-review-lite", mechanical_issues: 1}),
        ]));
        const branchRead = run(repo, home, ["bun", REVIEW_LOG, "read", "--branch"]);
        expect(branchRead.status, branchRead.stderr).toBe(0);
        const branchRecords = JSON.parse(branchRead.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        expect(branchRecords).toHaveLength(2);
        expect(branchRecords).toEqual(expect.arrayContaining([
            expect.objectContaining({type: "design-review", audit_id: "feature-audit"}),
            expect.objectContaining({type: "design-review-lite", mechanical_issues: 1}),
        ]));
    });

    test("a branch read is not blocked by another branch's invalid ledger", () => {
        const {repo, home, project} = createRepoFixture();
        writeReview(repo, home, {
            type: "design-review-lite",
            status: "clean",
            frontend_files: 1,
            findings: 0,
            mechanical_issues: 0,
            unresolved_visual_recommendations: 0,
        });
        writeFileSync(join(project, "old-feature-reviews.jsonl"), "{not json\n");
        const branchRead = run(repo, home, ["bun", REVIEW_LOG, "read", "--branch"]);
        expect(branchRead.status, branchRead.stderr).toBe(0);
        const records = JSON.parse(branchRead.stdout.split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        expect(records).toEqual([expect.objectContaining({type: "design-review-lite", findings: 0})]);
    });

    test("a persisted lite row whose status contradicts its findings fails the read", () => {
        const {repo, home, project} = createRepoFixture();
        writeReview(repo, home, {
            type: "design-review-lite",
            status: "clean",
            frontend_files: 1,
            findings: 0,
            mechanical_issues: 0,
            unresolved_visual_recommendations: 0,
        });
        const ledger = join(project, "main-reviews.jsonl");
        const row = JSON.parse(readFileSync(ledger, "utf8").trim()) as Record<string, unknown>;
        writeFileSync(ledger, `${JSON.stringify({...row, status: "issues_found"})}\n`);
        const result = run(repo, home, ["bun", REVIEW_LOG, "read"]);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("design-review-lite status must be clean for its findings count");
    });

    test("writes the branch ledger directly below the slug state directory", () => {
        const {repo, home, project} = createRepoFixture();
        writeReview(repo, home, {
            type: "review",
            plan: "none",
            status: "clean",
            issues_found: 0,
            critical: 0,
            informational: 0,
            quality_score: 10,
        });

        const ledger = join(project, "main-reviews.jsonl");
        expect(existsSync(ledger)).toBe(true);
        expect(readFileSync(ledger, "utf8")).toContain('"type":"review"');
    });

    test("rejects unsafe full Design Plan bindings and every lite Plan binding", () => {
        const {repo, home} = createRepoFixture();
        for (const record of [
            {type: "design-review", plan: "../other-plan.md"},
            {type: "design-review", plan: "none"},
            {type: "design-review-lite", plan: "valid-plan.md"},
        ]) {
            const fields = record.type === "design-review-lite"
                ? {
                    frontend_files: 1,
                    findings: 0,
                    mechanical_issues: 0,
                    unresolved_visual_recommendations: 0,
                }
                : {
                    visual_status: "PASS",
                    mode: "full",
                    audit_id: "invalid-plan-audit",
                    report_path: "/audit/invalid-plan.md",
                    issues_found: 0,
                    issues_fixed: 0,
                    unresolved: 0,
                };
            const result = run(repo, home, ["bun", REVIEW_LOG, "write"], JSON.stringify({
                ...fields,
                ...record,
                    status: "clean",
                }));
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/plan/i);
        }

        writeReview(repo, home, {
            type: "design-review",
            status: "clean",
            visual_status: "PASS",
            mode: "full",
            audit_id: "standalone-audit",
            report_path: "/audit/report.md",
            issues_found: 0,
            issues_fixed: 0,
            unresolved: 0,
        });
        expect(readReviews(repo, home)).toHaveLength(1);
    });
});

describe("design outside suggestions audit", () => {
    test("writes root-output suggestions with five fields and strict readback", () => {
        const {repo, home, project} = createRepoFixture();
        const commit = run(repo, home, ["git", "rev-parse", "--short", "HEAD"]).stdout.trim();
        const expected: Array<Record<string, unknown>> = [];
        for (const source of ["codex+subagent", "codex-only", "subagent-only", "unavailable"]) {
            for (const status of ["clean", "issues_found"]) {
                const result = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices"], JSON.stringify({
                    designOutsideVoices: {status, source},
                }));
                expect(result.status, result.stderr).toBe(0);
                const written = JSON.parse(result.stdout);
                expect(written.ledgerPath).toBe(join(project, "main-reviews.jsonl"));
                expect(written.records).toHaveLength(1);
                const record = written.records[0];
                expect(Object.keys(record)).toEqual(["type", "ts", "status", "source", "commit"]);
                expect(record).toEqual({type: "design-outside-voices", ts: expect.any(String), status, source, commit});
                expected.push(record);
            }
        }
        expect(readReviews(repo, home)).toEqual(expected);
        expect(readFileSync(join(project, "main-reviews.jsonl"), "utf8"))
            .toBe(`${expected.map((record) => JSON.stringify(record)).join("\n")}\n`);
        const repeated = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices"], JSON.stringify({
            designOutsideVoices: {status: "clean", source: "unavailable"},
        }));
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(readReviews(repo, home)).toHaveLength(9);
    });

    test("binds only explicitly supplied Plans and keeps root rows on their branch", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "design-main-plan-20260820-100000.md");
        const body = "# Plan\n\n## Problem Statement\nBuild it.\n";
        writeFileSync(plan, body);
        const input = JSON.stringify({designOutsideVoices: {status: "clean", source: "codex-only"}});
        const root = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices"], input);
        expect(root.status, root.stderr).toBe(0);
        const bound = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices", plan], input);
        expect(bound.status, bound.stderr).toBe(0);
        const record = JSON.parse(bound.stdout).records[0];
        expect(Object.keys(record)).toEqual(["type", "ts", "status", "source", "plan", "commit"]);
        expect(record.plan).toBe(basename(plan));
        expect(readFileSync(plan, "utf8")).toBe(body);
        expect(readReviews(repo, home)).toHaveLength(2);
        git(repo, home, "checkout", "-qb", "other");
        expect(readReviews(repo, home)).toEqual([record]);
    });

    test("rejects invalid inputs and Plan arguments before adding an audit row", () => {
        const {repo, home, project} = createRepoFixture();
        const valid = {designOutsideVoices: {status: "clean", source: "unavailable"}};
        for (const value of [
            {},
            {designOutsideVoices: {status: "clean"}},
            {designOutsideVoices: {status: "invalid", source: "unavailable"}},
            {designOutsideVoices: {status: "clean", source: "invalid"}},
            {designOutsideVoices: {status: "clean", source: "unavailable", extra: true}},
            {...valid, plan: "design-main-plan-20260820-100000.md"},
            {...valid, ts: "2026-09-10T00:00:00.000Z"},
        ]) {
            const result = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices"], JSON.stringify(value));
            expect(result.status, JSON.stringify(value)).toBe(1);
            expect(result.stdout).toBe("");
        }
        for (const args of [[""], ["one", "two"], [join(project, "missing-plan-20260820-100000.md")]]) {
            const result = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices", ...args], JSON.stringify(valid));
            expect(result.status, JSON.stringify(args)).toBe(1);
        }
        const pdr = run(repo, home, ["bun", REVIEW_LOG, "write-plan-design-review"], JSON.stringify({
            planDesignReview: {initial_score: 6, overall_score: 8, unresolved: 0, decisions_made: 1},
        }));
        expect(pdr.status).toBe(1);
        expect(pdr.stderr).toContain("requires <plan.md>");
        expect(existsSync(join(project, "main-reviews.jsonl"))).toBe(false);
    });

    test("preserves invalid stored root audit bytes on read and write failure", () => {
        const {repo, home, project} = createRepoFixture();
        const input = JSON.stringify({designOutsideVoices: {status: "clean", source: "unavailable"}});
        const first = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices"], input);
        expect(first.status, first.stderr).toBe(0);
        const path = join(project, "main-reviews.jsonl");
        const row = JSON.parse(first.stdout).records[0];
        const malformed = `${JSON.stringify({...row, plan: "none"})}\n`;
        writeFileSync(path, malformed);
        expect(run(repo, home, ["bun", REVIEW_LOG, "read"]).status).toBe(1);
        const result = run(repo, home, ["bun", REVIEW_LOG, "write-design-outside-voices"], input);
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("");
        expect(readFileSync(path, "utf8")).toBe(malformed);
    });
});

describe("public planning review inputs", () => {
    test.each(["write-plan-review", "write-autoplan"])("%s keeps reverted results current and exact retries unchanged", (command) => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        const body = "# Plan\n\n## Problem Statement\nBuild it.\n";
        writeFileSync(plan, body);
        const inputPath = join(home, "batch.json");
        const ledger = join(project, "main-reviews.jsonl");
        let previousCount: number | undefined;
        let previousResult = "";
        let previousLedger = "";
        let publications = 0;
        for (const unresolved of [1, 0, 1, 1, 0, 0]) {
            const input = planReviewInput({unresolved}, {
                source: "codex-only", findings: unresolved,
                consensus_confirmed: 0, consensus_disagree: 0,
            });
            const batch = {
                planReview: input.planReview,
                planReviewVoice: {
                    status: unresolved === 0 ? "clean" : "issues_found",
                    source: "codex+subagent", consensusConfirmed: unresolved, consensusDisagree: 0,
                },
                designReview: {
                    status: unresolved === 0 ? "clean" : "issues_found",
                    unresolved, issuesFound: 3, visualStatus: "pass",
                },
                engineeringReview: {
                    status: unresolved === 0 ? "clean" : "issues_open",
                    unresolved, issuesFound: 3, criticalGaps: 0, mode: "FULL_REVIEW",
                },
                engineeringReviewVoice: {
                    status: "clean", source: "unavailable", consensusConfirmed: 0, consensusDisagree: 0,
                },
            };
            writeFileSync(inputPath, `${JSON.stringify(batch, null, 2)}\n`);
            const result = command === "write-plan-review"
                ? writePlanReview(repo, home, plan, input)
                : run(repo, home, ["bun", REVIEW_LOG, command, plan, inputPath]);
            expect(result.status, result.stderr).toBe(0);
            if (unresolved === previousCount) {
                expect(result.stdout).toBe(previousResult);
                expect(readFileSync(ledger, "utf8")).toBe(previousLedger);
            } else {
                publications++;
                expect(result.stdout).not.toBe(previousResult);
                expect(readFileSync(ledger, "utf8").startsWith(previousLedger)).toBe(true);
            }
            const records = readReviews(repo, home);
            const written = JSON.parse(result.stdout).records as Array<Record<string, unknown>>;
            expect(records).toHaveLength(command === "write-plan-review" ? 2 * publications : 4 * publications + 1);
            expect(written[0]).toMatchObject({
                plan: basename(plan), unresolved,
                status: unresolved === 0 ? "clean" : "issues_open",
            });
            for (const record of written) {
                expect(records.filter((row) => (
                    row.type === record.type && row.plan === record.plan && row.phase === record.phase
                )).at(-1)).toEqual(record);
            }
            const rendered = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-eng-review", "--cross-model", ""]);
            expect(rendered.status, rendered.stderr).toBe(0);
            const output = JSON.parse(rendered.stdout);
            const status = unresolved === 0 ? "clean" : "issues_open";
            const row = output.dashboard.split("\n").find((line: string) => line.startsWith("| Plan Review |"));
            expect(row).toContain(`| Plan Review | ${publications} |`);
            expect(row).toContain(`| ${status}${command === "write-autoplan" ? " (via /autoplan)" : ""} | current |`);
            const report = readFileSync(output.reportPath, "utf8");
            const total = command === "write-autoplan" ? unresolved * 2 : unresolved;
            expect(report.trimEnd().split("\n").at(-1)).toBe(total === 0
                ? "NO UNRESOLVED DECISIONS"
                : `+ ${total} unresolved from prior reviews`);
            if (command === "write-plan-review") {
                expect(report).toContain(`| ${publications} | ${unresolved === 0 ? "clean" : "issues_found"} | ${unresolved} findings`);
            }
            previousCount = unresolved;
            previousResult = result.stdout;
            previousLedger = readFileSync(ledger, "utf8");
        }
        expect(readFileSync(plan, "utf8")).toBe(body);
    });

    test("scopes exact retries by Plan, review type, and current commit", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        const otherPlan = join(project, "other-main-plan-20260820-100000.md");
        const body = "# Plan\n\n## Problem Statement\nBuild it.\n";
        writeFileSync(plan, body);
        writeFileSync(otherPlan, body);
        const first = writePlanReview(repo, home, plan);
        expect(first.status, first.stderr).toBe(0);
        expect(writePlanReview(repo, home, otherPlan).status).toBe(0);
        writeReview(repo, home, {
            type: "plan-eng-review", plan: basename(plan), status: "clean",
            unresolved: 0, critical_gaps: 0, issues_found: 0, mode: "FULL_REVIEW",
        });
        const repeated = writePlanReview(repo, home, plan);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(first.stdout);
        expect(readReviews(repo, home)).toHaveLength(3);
        git(repo, home, "commit", "--allow-empty", "-qm", "Next fixture commit");
        const changed = writePlanReview(repo, home, plan);
        expect(changed.status, changed.stderr).toBe(0);
        expect(JSON.parse(changed.stdout).records[0].commit)
            .not.toBe(JSON.parse(first.stdout).records[0].commit);
        const retry = writePlanReview(repo, home, plan);
        expect(retry.status, retry.stderr).toBe(0);
        expect(retry.stdout).toBe(changed.stdout);
        expect(readReviews(repo, home)).toHaveLength(4);
    });

    test("does not reuse an older branch result after newer Plan evidence", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const input = planReviewInput({unresolved: 1});
        const first = writePlanReview(repo, home, plan, input);
        expect(first.status, first.stderr).toBe(0);
        git(repo, home, "checkout", "-qb", "other");
        writeReview(repo, home, {
            type: "plan-review", plan: basename(plan), status: "clean",
            ...planReviewInput().planReview as Record<string, unknown>, via: "autoplan",
        });
        const otherLedger = readFileSync(join(project, "other-reviews.jsonl"), "utf8");
        git(repo, home, "checkout", "main");
        const current = writePlanReview(repo, home, plan, input);
        expect(current.status, current.stderr).toBe(0);
        expect(current.stdout).not.toBe(first.stdout);
        const rendered = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-eng-review", "--cross-model", ""]);
        expect(rendered.status, rendered.stderr).toBe(0);
        expect(readFileSync(JSON.parse(rendered.stdout).reportPath, "utf8").trimEnd())
            .toEndWith("**UNRESOLVED DECISIONS:**\n+ 1 unresolved from prior reviews");
        const repeated = writePlanReview(repo, home, plan, input);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(current.stdout);
        expect(readReviews(repo, home)).toHaveLength(3);
        expect(readFileSync(join(project, "other-reviews.jsonl"), "utf8")).toBe(otherLedger);
    });

    test("publishes current evidence instead of reusing an expired review", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture-main-plan-20260820-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const first = writePlanReview(repo, home, plan);
        expect(first.status, first.stderr).toBe(0);
        const record = JSON.parse(first.stdout).records[0];
        record.ts = "2020-01-01T00:00:00.000Z";
        const stale = `${JSON.stringify(record)}\n`;
        const ledger = join(project, "main-reviews.jsonl");
        writeFileSync(ledger, stale);
        const current = writePlanReview(repo, home, plan);
        expect(current.status, current.stderr).toBe(0);
        expect(JSON.parse(current.stdout).records[0].ts).not.toBe(record.ts);
        expect(readFileSync(ledger, "utf8").startsWith(stale)).toBe(true);
        expect(readReviews(repo, home)).toHaveLength(2);
        const rendered = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(rendered.status, rendered.stderr).toBe(0);
        expect(JSON.parse(rendered.stdout).dashboard).toContain("| Plan Review | 1 |");
    });

    test("preserves the seven requirement fields and derives status in the five-object batch", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture--main-plan-20261010-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const inputPath = join(home, "batch.json");
        const voice = {status: "clean", source: "codex+subagent", consensusConfirmed: 0, consensusDisagree: 0};
        const input = {
            planReview: planReviewInput({
                unresolved: 1, critical_gaps: 1, issues_found: 2,
                mode: "SELECTIVE_EXPANSION", scope_proposed: 2, scope_accepted: 1, scope_deferred: 1,
            }).planReview,
            planReviewVoice: voice,
            designReview: null,
            engineeringReview: {status: "clean", unresolved: 0, issuesFound: 0, criticalGaps: 0, mode: "FULL_REVIEW"},
            engineeringReviewVoice: voice,
        };
        writeFileSync(inputPath, `${JSON.stringify(input, null, 2)}\n`);
        const first = run(repo, home, ["bun", REVIEW_LOG, "write-autoplan", plan, inputPath]);
        expect(first.status, first.stderr).toBe(0);
        const persisted = readReviews(repo, home);
        expect(persisted).toHaveLength(4);
        expect(persisted[0]).toMatchObject({
            type: "plan-review", status: "issues_open", via: "autoplan", plan: basename(plan),
            ...(input.planReview as Record<string, unknown>),
        });
        expect(persisted.filter((row) => row.type === "autoplan-voices")).toHaveLength(2);
        const repeated = run(repo, home, ["bun", REVIEW_LOG, "write-autoplan", plan, inputPath]);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(first.stdout);
        for (const planReview of [
            {status: "clean", unresolved: 0, issuesFound: 0},
            {...input.planReview as Record<string, unknown>, critical_gaps: -1},
        ]) {
            writeFileSync(inputPath, `${JSON.stringify({...input, planReview}, null, 2)}\n`);
            const rejected = run(repo, home, ["bun", REVIEW_LOG, "write-autoplan", plan, inputPath]);
            expect(rejected.status).toBe(1);
            expect(readReviews(repo, home)).toEqual(persisted);
        }
    });

    test("writes Case records through the generic writer without adding them to planning Outside Voice", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture--main-plan-20261010-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const record = {type: "plan-case-review", status: "issues_found", plan: basename(plan), unresolved: 1, issues_found: 2};
        writeReview(repo, home, record);
        writeReview(repo, home, {...record, plan: "other--main-plan-20261010-100000.md", issues_found: 99});
        const outside = {
            type: "outside-voice", status: "issues_found", plan: basename(plan),
            phase: "plan-case-review", source: "codex+subagent", findings: 2,
            consensus_confirmed: 1, consensus_disagree: 1,
        };
        writeReview(repo, home, outside);
        const rendered = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(rendered.status, rendered.stderr).toBe(0);
        const output = JSON.parse(rendered.stdout);
        expect(output.dashboard).toContain("| Plan Case Review | 1 |");
        expect(output.dashboard).toContain("issues_found; 2 issues; 1 unresolved");
        expect(output.dashboard).toContain("| Outside Voice | 0 |");
        const report = readFileSync(output.reportPath, "utf8");
        expect(report).toContain("| Plan Case Review | /parax:plan-case-review | Confirmed business scenarios | 1 | issues_found | 2 issues · 1 unresolved |");
        expect(report).toContain("eng review required");
        expect(report).not.toContain("99 issues");
        expect(report.trimEnd().endsWith("**UNRESOLVED DECISIONS:**\n+ 1 unresolved from prior reviews")).toBe(true);
        const before = readReviews(repo, home);
        for (const input of [
            {...record, status: "clean"},
            {...record, unresolved: 3},
            {...record, plan: "none"},
            {...record, mode: "FULL_REVIEW"},
            {...outside, source: "unavailable"},
            {...outside, plan: undefined},
            {...outside, source: "codex-only"},
        ]) {
            const rejected = run(repo, home, ["bun", REVIEW_LOG, "write"], JSON.stringify(input));
            expect(rejected.status, JSON.stringify(input)).toBe(1);
        }
        expect(readReviews(repo, home)).toEqual(before);
        writeReview(repo, home, {...record, status: "clean", unresolved: 0});
        expect(readReviews(repo, home).at(-1)).toMatchObject({status: "clean", issues_found: 2});
    });

    test.each(["plan-review", "plan-eng-review", "plan-case-review"])("%s outside findings accept non-negative integers and reject invalid writes", (phase) => {
        const {repo, home, project} = createRepoFixture();
        const record = {
            type: "outside-voice", status: "issues_found",
            plan: "review-fixture--main-plan-20261010-100000.md", phase,
            source: "codex-only", findings: 2, consensus_confirmed: 0, consensus_disagree: 0,
        };
        for (const findings of [0, 2]) {
            const input = {...record, findings, status: findings === 0 ? "clean" : "issues_found"};
            writeReview(repo, home, input);
            expect(readReviews(repo, home).at(-1)).toMatchObject(input);
        }
        const ledger = join(project, "main-reviews.jsonl");
        const before = readFileSync(ledger, "utf8");
        for (const findings of [-1, 1.5, "1", null, true, false, {}, []]) {
            const result = run(repo, home, ["bun", REVIEW_LOG, "write"], JSON.stringify({...record, findings}));
            expect(result.status, JSON.stringify(findings)).toBe(1);
            expect(result.stderr).toContain("outside-voice findings must be a non-negative integer");
            expect(readFileSync(ledger, "utf8")).toBe(before);
        }
        expect(readReviews(repo, home).map((row) => row.findings)).toEqual([0, 2]);
    });

    test.each(["plan-review", "plan-eng-review", "plan-case-review"])("%s stored outside findings reject invalid counts on read and append", (phase) => {
        const {repo, home, project} = createRepoFixture();
        const record = {
            type: "outside-voice", status: "issues_found",
            plan: "review-fixture--main-plan-20261010-100000.md", phase,
            source: "codex-only", findings: 2, consensus_confirmed: 0, consensus_disagree: 0,
        };
        writeReview(repo, home, record);
        const stored = readReviews(repo, home)[0]!;
        const ledger = join(project, "main-reviews.jsonl");
        for (const findings of [-1, 1.5, "1", null, true, false, {}, []]) {
            const malformed = `${JSON.stringify({...stored, findings})}\n`;
            writeFileSync(ledger, malformed);
            const read = run(repo, home, ["bun", REVIEW_LOG, "read"]);
            expect(read.status, JSON.stringify(findings)).toBe(1);
            expect(read.stderr).toContain("outside-voice findings must be a non-negative integer");
            expect(read.stdout).toBe("");
            const write = run(repo, home, ["bun", REVIEW_LOG, "write"], JSON.stringify(record));
            expect(write.status, write.stderr).toBe(1);
            expect(write.stderr).toContain("outside-voice findings must be a non-negative integer");
            expect(readFileSync(ledger, "utf8")).toBe(malformed);
        }
    });

    test.each([
        ["review-fixture--main-plan-20261010-100000.md", "review-fixture--main-case-20261010-100000.md"],
        ["plan--feature-plan-plan-20261010-100000.md", "plan--feature-plan-case-20261010-100000.md"],
    ])("keeps the exact independent CASE link for %s and rejects wrong references", (planName, caseName) => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, planName);
        const original = "# Plan\n\n## Problem Statement\nBuild it.\n";
        writeFileSync(plan, original);
        const absent = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(absent.status, absent.stderr).toBe(0);
        expect(readFileSync(JSON.parse(absent.stdout).reportPath, "utf8"))
            .toContain("| Plan Case Review | /parax:plan-case-review | Confirmed business scenarios | 0 | not run | — |");
        const casePath = join(project, caseName);
        const caseBody = "### S1: Read a record\nGiven a record\nWhen it is read\nThen it is returned\n";
        writeFileSync(casePath, caseBody);
        const first = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(first.status, first.stderr).toBe(0);
        const report = readFileSync(JSON.parse(first.stdout).reportPath, "utf8");
        expect(report).toContain(`| Plan Case Review | /parax:plan-case-review | Confirmed business scenarios | 0 | not run | [${caseName}](<${casePath}>) |`);
        expect(report).not.toContain(caseBody);
        writeFileSync(plan, `${original}\n## PARAX REVIEW REPORT\n\n${report}`);
        const repeated = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(readFileSync(JSON.parse(repeated.stdout).reportPath, "utf8")).toBe(report);
        writeFileSync(plan, `${original}\n## PARAX REVIEW REPORT\n\n${report.replace(casePath, join(project, "other--main-case-20261010-100000.md"))}`);
        const wrong = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(wrong.status).toBe(1);
        expect(wrong.stderr).toContain("does not match the selected Plan CASE path");
        writeFileSync(plan, `${original}\n## PARAX REVIEW REPORT\n\n${report}`);
        rmSync(casePath);
        const missing = run(repo, home, ["bun", REVIEW_LOG, "render-report", plan, "--review", "plan-review", "--cross-model", ""]);
        expect(missing.status).toBe(1);
        expect(missing.stderr).toContain("referenced CASE file is missing");
    });

    test("rejects dual-source standalone requirement input before writing any record", () => {
        const {repo, home, project} = createRepoFixture();
        const plan = join(project, "review-fixture--main-plan-20261010-100000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
        const rejected = writePlanReview(repo, home, plan, planReviewInput({}, {
            source: "codex+subagent", findings: 0, consensus_confirmed: 0, consensus_disagree: 0,
        }));
        expect(rejected.status).toBe(1);
        expect(readReviews(repo, home)).toEqual([]);
    });
});
