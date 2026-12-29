/**
 * @fileoverview 验证计划产物 CLI 的替换、读取和完整性检查
 */
import {seedPlan, projectRows, planBody, handoffCase} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join, sep} from "node:path";

import {PLAN_BASE_SECTION_FIELDS} from "../lib/services/plan.ts";
import type {DesignSystemInput} from "../lib/design/design-system.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan.ts");
const RESTORE_CLI = join(ROOT, "bin", "parax-plan-restore.ts");
const dirs: string[] = [];

/**
 * 隔离的规范计划仓库
 */
interface PlanFixture {
    root: string;
    repo: string;
    home: string;
    dir: string;
    plan: string;
}

const fixtures: PlanFixture[] = [];

/**
 * 在隔离仓库中发布供修订的计划
 * @param fields 本份计划使用的语义内容
 */
function fixture(fields: Record<string, string> = {}): PlanFixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "plan fixture"],
        ["config", "user.email", "plan@fixture.test"],
    ]) {
        const result = Bun.spawnSync(["git", ...args], {cwd: repo, stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(Bun.spawnSync(["git", "add", "README.md"], {cwd: repo}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "commit", "-qm", "fixture"], {cwd: repo}).exitCode).toBe(0);
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
    const published = Bun.spawnSync([process.execPath, CLI, "publish"], {
        cwd: repo,
        env,
        stdin: Buffer.from(JSON.stringify({
            ...Object.fromEntries(PLAN_BASE_SECTION_FIELDS.map(([field]) => [field, null])),
            title: "Build it",
            problemStatement: "Build it.",
            independentReviewEvidence: null,
            reviewerConcerns: null,
            ...fields,
        })),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(published.exitCode, published.stderr.toString()).toBe(0);
    const plan = published.stdout.toString().split("\n")[0]!.slice("PLAN_PUBLISHED=".length);
    const created = {root, repo, home, dir: join(home, ".parax", "projects", basename(dirname(plan))), plan};
    mkdirSync(created.dir, {recursive: true});
    fixtures.push(created);
    return created;
}

/**
 * 运行计划产物 CLI
 * @param args CLI 参数
 * @returns 子进程结果
 */
function run(...args: string[]): {status: number; stdout: string; stderr: string} {
    return runWithInput(undefined, ...args);
}

/**
 * 通过标准输入运行计划产物 CLI
 * @param input 标准输入正文
 * @param args CLI 参数
 * @returns 子进程结果
 */
function runWithInput(
    input: string | undefined,
    ...args: string[]
): {status: number; stdout: string; stderr: string} {
    const fx = fixtures.findLast((candidate) => args.some((arg) => arg.startsWith(`${candidate.root}${sep}`)))
        ?? fixtures.findLast((candidate) => args.includes(candidate.plan));
    const result = Bun.spawnSync(["bun", CLI, ...args], {
        cwd: fx?.repo ?? ROOT,
        env: fx
            ? {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")}
            : process.env,
        stdin: input === undefined ? "ignore" : Buffer.from(input),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode ?? -1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 通过生产命令捕获规范恢复点
 * @param plan 正式计划引用
 * @returns 恢复点 ID
 */
function captureRestore(plan: string): string {
    const fx = fixtures.findLast((candidate) => candidate.plan === plan)!;
    const result = Bun.spawnSync([process.execPath, RESTORE_CLI, "capture", plan], {
        cwd: fx.repo,
        env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    const receipt = result.stdout.toString().trim();
    expect(receipt).toStartWith("RESTORE_FILE=");
    return receipt.slice("RESTORE_FILE=".length);
}

/**
 * 创建完整计划修订的生产暂存文件
 * @param plan 正式计划引用
 * @param content 修订正文
 * @returns 工作稿路径
 */
function stageRevision(plan: string, content?: string): {body: string} {
    const prepared = run("prepare-revision", plan);
    expect(prepared.status, prepared.stderr).toBe(0);
    const values = Object.fromEntries(prepared.stdout.trim().split("\n").map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
    }));
    const body = values["PLAN_TEMP"]!;
    expect(values["PLAN_FILE"]).toBe(plan);
    if (content !== undefined) {
        writeFileSync(body, content);
    }
    return {body};
}

/**
 * 构建设计系统结构化语义输入
 * @param project 项目名称
 * @param productContext 产品背景正文
 * @param decision 决策名称
 * @returns 闭合语义输入
 */
function designInput(
    project: string,
    productContext = "Fixture context.",
    decision = "Initial system",
): DesignSystemInput {
    return {
        project,
        product_context: productContext,
        aesthetic_direction: "Industrial.",
        typography: "Use a readable sans serif.",
        color: "Use a restrained primary palette.",
        spacing: "Use a 4px base unit.",
        layout: "Use a disciplined grid.",
        motion: "Use minimal functional motion.",
        decision: {
            date: "2026-08-30",
            decision,
            rationale: "Approved design direction.",
        },
    };
}

/**
 * 写入设计系统结构化语义输入
 * @param path 临时 JSON 路径
 * @param project 项目名称
 * @param productContext 产品背景正文
 * @param decision 决策名称
 */
function writeDesignInput(
    path: string,
    project: string,
    productContext = "Fixture context.",
    decision = "Initial system",
): void {
    writeFileSync(
        path,
        `${JSON.stringify(designInput(project, productContext, decision), null, 2)}\n`,
    );
}

/**
 * 读取夹具项目的正式正文
 * @param plan 方案引用
 */
function durableBody(plan: string): string {
    return planBody(fixtures.findLast((fx) => fx.plan === plan)!.dir, plan);
}

afterEach(() => {
    fixtures.length = 0;
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan artifact CLI", () => {
    test.each(["", "--help", "unknown"])("usage separates formal references from drafts without an operand: %s", command => {
        const result = command ? run(command) : run();
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("publish-revision <plan-ref> <revision.md>");
        expect(result.stderr).toContain("set-restore-point <revision.md> <restore-id>");
    });

    test.each([
        ["set-restore-point", "<restore-id>"],
        ["replace-base", "<input.json>"],
        ["replace-failure-modes", "<input.json>"],
        ["replace-eng-failure-modes", "<input.json>"],
        ["replace-tasks", "<input.json>"],
        ["replace-review-report", "<body.md>"],
    ] as const)("%s names its required revision input", (command, input) => {
        const result = run(command, "draft.md");
        expect(result.status).toBe(2);
        expect(result.stderr.trim()).toBe(`usage: parax-plan.ts ${command} <revision.md> ${input}`);
    });

    test("atomically replaces a complete validated plan", () => {
        const {dir, plan} = fixture();
        const before = projectRows(dir, "SELECT id FROM parax_plans");
        const text = [
            "# Plan: Build it",
            "",
            "## Problem Statement",
            "",
            "Build the corrected requirement.",
            "",
            "## PARAX REVIEW REPORT",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
        ].join("\n");
        const staged = stageRevision(plan, text);

        expect(run("publish-revision", plan, staged.body)).toEqual({
            status: 0,
            stdout: "PLAN_REVISION_PUBLISHED\n",
            stderr: "",
        });
        expect(durableBody(plan)).toBe(text);
        expect(existsSync(staged.body)).toBe(false);
        expect(projectRows(dir, "SELECT id FROM parax_plans")).toEqual(before);
        const revisionDir = dirname(staged.body);
        if (existsSync(revisionDir)) {
            expect(readdirSync(revisionDir).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
                .toBe(false);
        }
    });

    test("preserves the durable mode and creates private revision staging files", () => {
        const {plan, home} = fixture();
        const db = join(home, ".parax", "parax.db");
        chmodSync(db, 0o640);
        const revised = "# Plan: Build it\n\n## Problem Statement\n\nPreserve the file mode.\n";
        const staged = stageRevision(plan, revised);

        expect(statSync(staged.body).mode & 0o777).toBe(0o600);
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        expect(statSync(db).mode & 0o777).toBe(0o640);
        expect(durableBody(plan)).toBe(revised);
    });

    test("rejects a stale report draft but accepts the same published body", () => {
        const {plan, dir} = fixture();
        const original = durableBody(plan);
        const changed = original.replace("Build it.", "Build the revised requirement.");
        const report = `${original}\n## PARAX REVIEW REPORT\n\nApproved.\n`;
        const first = stageRevision(plan, changed);
        const stale = stageRevision(plan, report);
        const same = stageRevision(plan, changed);

        expect(run("publish-revision", plan, first.body).status).toBe(0);
        expect(run("publish-revision", plan, stale.body)).toEqual({
            status: 2, stdout: "", stderr: "PLAN: STALE_REVISION\n",
        });
        expect(durableBody(plan)).toBe(changed);
        expect(projectRows(dir, "SELECT content FROM parax_search_fts WHERE source_table = 'parax_plans'"))
            .toEqual([{content: changed}]);
        expect(readFileSync(stale.body, "utf8")).toBe(report);
        expect(readFileSync(`${stale.body}.original`, "utf8")).toBe(original);
        expect(statSync(`${stale.body}.original`).mode & 0o777).toBe(0o600);
        expect(run("publish-revision", plan, same.body).status).toBe(0);
        expect(existsSync(`${same.body}.original`)).toBe(false);
        expect(existsSync(`${first.body}.original`)).toBe(false);
    });

    test("rejects a renamed revision and keeps the draft, published Plan and index intact", () => {
        const {dir, plan} = fixture();
        const original = durableBody(plan);
        const renamed = original.replace("# Plan: Build it", "# Plan: Rename it");
        const {body} = stageRevision(plan, renamed);
        expect(run("publish-revision", plan, body)).toEqual({
            status: 2, stdout: "", stderr: "PLAN: BASE_METADATA_MISMATCH\n",
        });
        expect(readFileSync(body, "utf8")).toBe(renamed);
        expect(durableBody(plan)).toBe(original);
        expect(projectRows(dir, "SELECT title, content FROM parax_search_fts WHERE source_table = 'parax_plans'"))
            .toEqual([{title: "Build it", content: original}]);
    });

    test("rejects a revision paired with another Plan and preserves both copies", () => {
        const {dir, plan} = fixture();
        const other = `parax-plan://${basename(dir)}/other--main-plan-20260101-120000.md`;
        const original = "# Plan: Another requirement\n";
        seedPlan(dir, other, original);
        const staged = stageRevision(plan);
        const before = readFileSync(staged.body, "utf8");
        const result = run("publish-revision", other, staged.body);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PLAN: INVALID_STAGED_PLAN_PATH");
        expect(planBody(dir, other)).toBe(original);
        expect(readFileSync(staged.body, "utf8")).toBe(before);
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
    });

    test("rejects a draft from another project with the same Plan basename", () => {
        const {dir, plan, repo, home} = fixture();
        const {body} = stageRevision(plan);
        const otherDir = join(dirname(dir), "other-project");
        mkdirSync(otherDir);
        const other = `parax-plan://other-project/${basename(plan)}`;
        const original = "# Plan: Other project\n";
        seedPlan(otherDir, other, original);
        const before = readFileSync(body, "utf8");
        const result = Bun.spawnSync([process.execPath, CLI, "publish-revision", other, body], {
            cwd: repo,
            env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax"), PARAX_PROJECT_SLUG: "other-project"},
        });
        expect(result.exitCode).toBe(2);
        expect(result.stderr.toString()).toContain("PLAN: INVALID_STAGED_PLAN_PATH");
        expect(planBody(dir, other)).toBe(original);
        expect(readFileSync(body, "utf8")).toBe(before);
    });

    test("phase publication accepts the source draft and rejects a cross-Plan pair", () => {
        const {dir, plan, home, repo} = fixture();
        const other = `parax-plan://${basename(dir)}/other--main-plan-20260101-120000.md`;
        seedPlan(dir, other, "# Plan: Other\n");
        const {body} = stageRevision(plan, "# Plan: Build it\n\n## Implementation Tasks\n\n_No tasks._\n");
        const cli = join(ROOT, "bin", "parax-phase-tasks.ts");
        const options = {cwd: repo, env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")}};
        const wrong = Bun.spawnSync([process.execPath, cli, "publish", "plan-review", other, body], options);
        expect(wrong.exitCode).toBe(1);
        expect(wrong.stderr.toString()).toContain("PHASE_TASKS: INVALID_TASK_SOURCE_PATH");
        const right = Bun.spawnSync([process.execPath, cli, "publish", "plan-review", plan, body], options);
        expect(right.exitCode, right.stderr.toString()).toBe(0);
        expect(right.stdout.toString()).toStartWith("PHASE_TASKS_PUBLISHED=");
    });

    test("reports permission errors when parax.db is unreadable", () => {
        const {plan, home} = fixture();
        const db = join(home, ".parax", "parax.db");
        chmodSync(db, 0);
        try {
            const result = run("read-published", plan);
            expect(result.status).toBe(2);
            expect(result.stderr).toMatch(/EACCES|permission denied|unable to open database file/i);
        } finally {
            chmodSync(db, 0o600);
        }
    });

    test("serializes staged writers with final publication without losing successful edits", async () => {
        const fx = fixture();
        seedPlan(fx.dir, fx.plan,
            `# Plan: Build it\n\n## Problem Statement\n${"x".repeat(2 * 1024 * 1024)}\n`,
        );
        const report = join(fx.dir, "review.md");
        writeFileSync(report, "NO UNRESOLVED DECISIONS\n");
        const staged = stageRevision(fx.plan);
        const options = {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe" as const,
            stderr: "pipe" as const,
        };

        const writer = Bun.spawn([
            process.execPath,
            CLI,
            "replace-review-report",
            staged.body,
            report,
        ], options);
        const publisher = Bun.spawn([
            process.execPath,
            CLI,
            "publish-revision",
            fx.plan,
            staged.body,
        ], options);
        const [writerResult, publisherResult] = await Promise.all([
            Promise.all([
                writer.exited,
                new Response(writer.stdout).text(),
                new Response(writer.stderr).text(),
            ]),
            Promise.all([
                publisher.exited,
                new Response(publisher.stdout).text(),
                new Response(publisher.stderr).text(),
            ]),
        ]);

        expect(publisherResult[0], publisherResult[2]).toBe(0);
        expect(publisherResult[1]).toBe("PLAN_REVISION_PUBLISHED\n");
        const persisted = planBody(fx.dir, fx.plan);
        if (writerResult[0] === 0) {
            expect(writerResult[1]).toBe("REVIEW_REPORT_REPLACED\n");
            expect(persisted).toContain("## PARAX REVIEW REPORT");
        } else {
            expect(writerResult[2]).toMatch(/INVALID_STAGED_PLAN_PATH|UNREADABLE_PLAN/);
            expect(persisted).not.toContain("## PARAX REVIEW REPORT");
        }
        expect(run("read-published", fx.plan).status).toBe(0);
        expect(existsSync(`${staged.body}.lock`)).toBe(false);
    });

    test("preserves distinct section writes from concurrent revision processes", async () => {
        const fx = fixture();
        const {dir, plan} = fx;
        const review = join(dir, "review.md");
        const proposal = join(dir, "proposal.json");
        const direction = join(dir, "direction.md");
        seedPlan(fx.dir, plan,
            `# Plan: Build it\n\n## Problem Statement\n${"x".repeat(8 * 1024 * 1024)}\n`,
        );
        writeFileSync(review, "NO UNRESOLVED DECISIONS\n");
        writeDesignInput(proposal, "Concurrent Fixture", "Concurrent context.");
        writeFileSync(
            direction,
            `${join(dir, "designs/design-system-20260910/variant-A.png")}\nPreserve every section\n`,
        );
        const staged = stageRevision(plan);

        const children = [
            ["replace-review-report", review],
            ["replace-design-proposal", proposal],
            ["replace-design-direction", direction],
        ].map(([command, input]) => Bun.spawn([
            process.execPath,
            CLI,
            command!,
            staged.body,
            input!,
        ], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));
        expect(results).toEqual(Array.from({length: 3}, () => ({exitCode: 0, stderr: ""})));

        const revised = JSON.parse(run("read-revision", staged.body).stdout);
        expect(revised.body).toContain("NO UNRESOLVED DECISIONS");
        expect(revised.body).toContain("# Design System \u2014 Concurrent Fixture");
        expect(revised.approvedDesignDirection).toBe(`${join(dir, "designs/design-system-20260910/variant-A.png")}\nPreserve every section\n`);
        expect(readdirSync(dirname(staged.body)).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
            .toBe(false);
    });

    test("keeps the current plan visible after a failed staged revision and accepts a corrected rerun", () => {
        const {plan} = fixture();
        const before = durableBody(plan);
        const invalid = [
            "# Plan: Build it",
            "",
            "## Unknown Node",
            "Misplaced text.",
            "",
        ].join("\n");
        const staged = stageRevision(plan, invalid);

        expect(JSON.parse(run("read-published", plan).stdout).planPath).toBe(plan);
        const rejected = run("publish-revision", plan, staged.body);
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain("INVALID_PLAN_ARTIFACT");
        expect(durableBody(plan)).toBe(before);
        expect(readFileSync(staged.body, "utf8")).toBe(invalid);
        expect(JSON.parse(run("read-published", plan).stdout).planPath).toBe(plan);

        const corrected = [
            "# Plan: Build it",
            "",
            "## Problem Statement",
            "",
            "Build the corrected requirement.",
            "",
        ].join("\n");
        writeFileSync(staged.body, corrected);
        expect(run("publish-revision", plan, staged.body)).toEqual({
            status: 0,
            stdout: "PLAN_REVISION_PUBLISHED\n",
            stderr: "",
        });
        expect(durableBody(plan)).toBe(corrected);
        expect(existsSync(staged.body)).toBe(false);
        expect(JSON.parse(run("read-published", plan).stdout).planPath).toBe(plan);
    });

    test("replaces approved mockups in a revision", () => {
        const {root, dir, plan} = fixture();
        const staged = stageRevision(plan);
        const input = join(root, "approved-mockups.input");
        const mockups = [{
            screen: "Settings",
            path: join(dir, "designs/settings-20260910/variant-A.png"),
            direction: "Compact layout",
            notes: "Keep keyboard access",
        }];
        writeFileSync(input, JSON.stringify({mockups}) + "\n");

        expect(run("replace-mockups", staged.body, input)).toEqual({
            status: 0,
            stdout: "APPROVED_MOCKUPS_REPLACED\n",
            stderr: "",
        });
        const readback = run("read-revision", staged.body);
        expect(readback.status, readback.stderr).toBe(0);
        const snapshot = JSON.parse(readback.stdout);
        expect(snapshot.approvedMockups).toEqual(mockups);
        expect(snapshot.body).toContain("| Screen/Section | Mockup Path | Direction | Notes |");
        expect(durableBody(plan)).toBe("# Plan: Build it\n\n## Problem Statement\n\nBuild it.\n");
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        const published = run("read-published", plan);
        expect(published.status, published.stderr).toBe(0);
        expect(JSON.parse(published.stdout).approvedMockups).toEqual(mockups);
    });

    test("appends a mockup only to the selected Plan and only after publication", () => {
        const {root, dir, plan} = fixture();
        const background = `parax-plan://${basename(dir)}/other--main-plan-20260101-120000.md`;
        const original = "# Plan: Background queue\n";
        seedPlan(dir, background, original);
        const profile = {screen: "Profile", path: join(dir, "designs/profile-20260910/variant-A.png"), direction: "Compact", notes: "Keep keyboard access"};
        const queue = {screen: "Sample queue", path: join(dir, "designs/queue-20260910/variant-D.png"), direction: "Recovery beside evidence", notes: "Readable recovery"};
        const input = join(root, "full-list.json");
        const initial = stageRevision(plan);
        writeFileSync(input, JSON.stringify({mockups: [profile]}));
        expect(run("replace-mockups", initial.body, input).status).toBe(0);
        expect(run("publish-revision", plan, initial.body).status).toBe(0);
        const before = run("read-published", plan);
        expect(before.status, before.stderr).toBe(0);
        const {body} = stageRevision(plan);
        expect(JSON.parse(run("read-revision", body).stdout)).toMatchObject({planPath: body, approvedMockups: [profile]});
        const mockups = [profile, queue];
        writeFileSync(input, JSON.stringify({mockups}));
        expect(run("replace-mockups", body, input).status).toBe(0);
        expect(JSON.parse(run("read-revision", body).stdout).approvedMockups).toEqual(mockups);
        expect(run("read-published", plan)).toEqual(before);
        expect(run("publish-revision", plan, body).status).toBe(0);
        expect(JSON.parse(run("read-published", plan).stdout)).toMatchObject({planPath: plan, approvedMockups: mockups});
        expect(planBody(dir, background)).toBe(original);
    });

    test("keeps durable and staged writer targets separate", () => {
        const {dir, plan} = fixture();
        const proposal = join(dir, "proposal.json");
        const current = durableBody(plan);
        writeDesignInput(proposal, "Staged Fixture", "Staged context.");
        const staged = stageRevision(plan);

        const stagedAgainstDurable = run("replace-design-proposal", plan, proposal);
        expect(stagedAgainstDurable.status).toBe(2);
        expect(stagedAgainstDurable.stderr).toContain("PLAN: INVALID_STAGED_PLAN_PATH");
        expect(durableBody(plan)).toBe(current);
        expect(readFileSync(staged.body, "utf8")).toBe(current);

        expect(run("replace-design-proposal", staged.body, proposal)).toEqual({
            status: 0,
            stdout: "DESIGN_PROPOSAL_REPLACED\n",
            stderr: "",
        });
        expect(durableBody(plan)).toBe(current);
        expect(readFileSync(staged.body, "utf8")).toContain("# Design System \u2014 Staged Fixture");
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        expect(durableBody(plan)).toContain("# Design System \u2014 Staged Fixture");
    });

    test("renders the fixed Plan base and restore metadata from closed semantic input", () => {
        const {root, plan} = fixture({
            constraints: "Retire this constraint.",
            independentReviewEvidence: "The outside review challenged the failure path.",
            reviewerConcerns: "Keep the deployment concern.",
        });
        const original = durableBody(plan);
        const staged = stageRevision(plan);
        const input = join(root, "plan-base.json");
        const restore = captureRestore(plan);
        const replacement = {
            supersedes: null,
            restorePoint: restore,
            sections: {
                problemStatement: "Build the reliable behavior.",
                motivation: "Users need deterministic results.",
                constraints: null,
                narrowestWedge: "Publish one complete revision.",
                nonGoals: null,
                premises: "The repository is writable.",
                approachesConsidered: "Compare the typed and ad hoc writers.",
                recommendedApproach: "Use the typed Plan writer.",
                risksAndDrawbacks: "Malformed drafts are rejected.",
                dependencies: "None.",
                openQuestions: null,
                successCriteria: "The semantic input round-trips exactly.",
                distributionPlan: "Ship the generated Skills.",
                nextSteps: "Run the planning review chain.",
            },
            independentReviewEvidence: "The outside review challenged the failure path.",
        };

        expect(run("set-restore-point", staged.body, restore)).toEqual({
            status: 0,
            stdout: "PLAN_RESTORE_POINT_SET\n",
            stderr: "",
        });
        const before = readFileSync(staged.body, "utf8");
        for (const change of [{supersedes: "other--main-plan-20260101-120000.md"}, {restorePoint: null}]) {
            writeFileSync(input, JSON.stringify({...replacement, ...change}));
            const invalid = run("replace-base", staged.body, input);
            expect(invalid.status).toBe(2);
            expect(invalid.stderr).toContain("PLAN: BASE_METADATA_MISMATCH");
            expect(readFileSync(staged.body, "utf8")).toBe(before);
        }
        writeFileSync(input, JSON.stringify(replacement));
        expect(run("replace-base", staged.body, input)).toEqual({
            status: 0,
            stdout: "PLAN_BASE_REPLACED\n",
            stderr: "",
        });
        const read = run("read-revision", staged.body);
        expect(read.status, read.stderr).toBe(0);
        expect(JSON.parse(read.stdout).planBase).toEqual({
            ...replacement,
            title: "Build it",
            reviewerConcerns: "Keep the deployment concern.",
        });

        expect(durableBody(plan)).toBe(original);
        const rendered = readFileSync(staged.body, "utf8");
        expect(rendered).not.toContain("## Constraints");
        expect(rendered).toContain(
            `# Plan: Build it\n\n<!-- /autoplan restore point: ${restore} -->\n\n## Problem Statement`,
        );
        expect(rendered).toContain(
            "## Problem Statement\n\nBuild the reliable behavior.",
        );
        expect(rendered).toContain(
            "## Independent Review Evidence\n\nThe outside review challenged the failure path.",
        );
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        expect(durableBody(plan)).toBe(rendered);
    });

    test("removes the last section without treating a field terminator as content", () => {
        const expected = "Keep this hard break.  \n    Indented example.  ";
        const {plan, root} = fixture({problemStatement: `${expected}\n`, nextSteps: "Remove this step."});
        const {body} = stageRevision(plan);
        const {sections, supersedes, restorePoint, independentReviewEvidence} = JSON.parse(run("read-revision", body).stdout).planBase;
        expect(sections.problemStatement).toBe(expected);
        const input = join(root, "base.json");
        writeFileSync(input, JSON.stringify({supersedes, restorePoint, independentReviewEvidence, sections: {...sections, nextSteps: null}}));
        expect(run("replace-base", body, input).status).toBe(0);
        expect(run("publish-revision", plan, body).status).toBe(0);
        const result = JSON.parse(run("read-published", plan).stdout);
        expect(result.body.endsWith(`${expected}\n`)).toBe(true);
        expect(result.planBase.sections.problemStatement).toBe(expected);
        expect(result.planBase.sections.nextSteps).toBeNull();
    });

    test("updates only supplied Plan base fields from standard input", () => {
        const {plan, root} = fixture({
            problemStatement: "Build the original behavior.",
            motivation: "Preserve this motivation.",
        });
        const original = durableBody(plan);
        const staged = stageRevision(plan);
        const tasks = join(root, "tasks.json");
        writeFileSync(tasks, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-review."}));
        expect(run("replace-tasks", staged.body, tasks).status).toBe(0);
        const report = join(root, "report.md");
        writeFileSync(report, "NO UNRESOLVED DECISIONS\n");
        expect(run("replace-review-report", staged.body, report).status).toBe(0);
        const input = JSON.stringify({
            problemStatement: "Build the revised behavior.",
            constraints: "Keep publication atomic.",
            independentReviewEvidence: "The independent check confirmed the boundary.",
            reviewerConcerns: "Check the rollout schedule.",
        });

        expect(runWithInput(input, "update-base", staged.body)).toEqual({
            status: 0,
            stdout: "PLAN_BASE_UPDATED\n",
            stderr: "",
        });
        expect(durableBody(plan)).toBe(original);
        const revised = JSON.parse(run("read-revision", staged.body).stdout);
        expect(revised.planPath).toBe(staged.body);
        expect(revised.planBase.title).toBe("Build it");
        expect(revised.planBase.reviewerConcerns).toBe("Check the rollout schedule.");
        expect(revised.planBase.sections).toMatchObject({
            problemStatement: "Build the revised behavior.",
            motivation: "Preserve this motivation.",
            constraints: "Keep publication atomic.",
        });
        expect(revised.planBase.independentReviewEvidence).toBe(
            "The independent check confirmed the boundary.",
        );
        expect(revised.body).not.toContain("Build the original behavior.");
        const constraintsIndex = revised.body.indexOf("## Constraints");
        expect(constraintsIndex).toBeGreaterThan(-1);
        expect(constraintsIndex).toBeLessThan(revised.body.indexOf("## Implementation Tasks"));
        expect(revised.implementationTasks).toEqual({
            tasks: [],
            placeholder: "No new tasks from plan-review.",
        });
        expect(revised.body).toContain(
            "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS",
        );
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        expect(durableBody(plan)).toBe(revised.body);
        const published = run("read-published", plan);
        expect(published.status, published.stderr).toBe(0);
        expect(JSON.parse(published.stdout)).toEqual({...revised, planPath: plan});
    });

    test("rejects invalid partial Plan base input without changing either Plan copy", () => {
        const {plan} = fixture();
        const original = durableBody(plan);
        const staged = stageRevision(plan);
        const cases = [
            {input: "{}", error: "requires at least one field"},
            {input: "null", error: "expected object"},
            {input: JSON.stringify({motivation: null}), error: "must be a non-empty string"},
            {input: JSON.stringify({motivation: "  "}), error: "must be a non-empty string"},
            {input: JSON.stringify({motivation: 1}), error: "must be a non-empty string"},
            {input: JSON.stringify({unknown: "value"}), error: "expected only"},
            {input: JSON.stringify({title: "Changed title"}), error: "expected only"},
            {
                input: JSON.stringify({motivation: "Body.\n\n## Injected\nInvalid."}),
                error: "cannot contain a first- or second-level heading",
            },
            {input: "not-json", error: "expected JSON"},
        ];

        for (const entry of cases) {
            const result = runWithInput(entry.input, "update-base", staged.body);
            expect(result.status, entry.input).toBe(2);
            expect(result.stderr, entry.input).toContain(entry.error);
            expect(readFileSync(staged.body, "utf8"), entry.input).toBe(original);
        }
        expect(durableBody(plan)).toBe(original);

        const durableTarget = runWithInput(
            JSON.stringify({motivation: "Valid body."}),
            "update-base",
            plan,
        );
        expect(durableTarget.status).toBe(2);
        expect(durableTarget.stderr).toContain("PLAN: INVALID_STAGED_PLAN_PATH");
        expect(durableBody(plan)).toBe(original);
        expect(readFileSync(staged.body, "utf8")).toBe(original);
    });

    test("rejects an unknown restore ID without changing the revision or published Plan", () => {
        const {plan} = fixture();
        const staged = stageRevision(plan);
        const durableBefore = durableBody(plan);
        const stagedBefore = readFileSync(staged.body, "utf8");

        const result = run("set-restore-point", staged.body, crypto.randomUUID());
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PLAN: INVALID_RESTORE_POINT_PATH");
        expect(readFileSync(staged.body, "utf8")).toBe(stagedBefore);
        expect(durableBody(plan)).toBe(durableBefore);
    });

    test("rejects malformed or stale restore metadata without changing the staged Plan", () => {
        const malformedFixture = fixture();
        const malformedStage = stageRevision(
            malformedFixture.plan,
            planBody(malformedFixture.dir, malformedFixture.plan),
        );
        const malformedRestore = captureRestore(malformedFixture.plan);
        projectRows(malformedFixture.dir, "UPDATE parax_plan_restores SET original_plan = '' WHERE id = ?", malformedRestore);
        const malformedBefore = readFileSync(malformedStage.body, "utf8");
        const malformed = run(
            "set-restore-point",
            malformedStage.body,
            malformedRestore,
        );
        expect(malformed.status).toBe(2);
        expect(malformed.stderr).toContain("Plan artifact cannot be empty");
        expect(readFileSync(malformedStage.body, "utf8")).toBe(malformedBefore);

        const staleFixture = fixture();
        const staleStage = stageRevision(staleFixture.plan, planBody(staleFixture.dir, staleFixture.plan));
        seedPlan(staleFixture.dir, staleFixture.plan, "# Plan: Build it\n\n## Problem Statement\nChanged concurrently.\n");
        const staleRestore = captureRestore(staleFixture.plan);
        const staleBefore = readFileSync(staleStage.body, "utf8");
        const stale = run("set-restore-point", staleStage.body, staleRestore);
        expect(stale.status).toBe(2);
        expect(stale.stderr).toContain("PLAN: RESTORE_POINT_MISMATCH");
        expect(readFileSync(staleStage.body, "utf8")).toBe(staleBefore);
    });

    test("publishes engineering nodes from semantic input and returns all nine strict snapshot keys", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan);
        const failureInput = join(root, "failure-modes.json");
        const taskInput = join(root, "implementation-tasks.json");
        writeFileSync(failureInput, `${JSON.stringify([{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
            logged: "partial",
        }])}\n`);
        writeFileSync(taskInput, `${JSON.stringify({
            tasks: [{
                checked: false,
                priority: "P1",
                component: "storage",
                title: "Handle failed writes",
                surfacedBy: "plan-eng-review",
                effortHuman: "~2h",
                effortCc: "~45min",
                files: ["src/storage.ts", "test/storage.test.ts"],
                verify: "bun test test/storage.test.ts",
            }],
            placeholder: null,
        })}\n`);

        expect(run("replace-failure-modes", staged.body, failureInput)).toEqual({
            status: 0,
            stdout: "FAILURE_MODES_REPLACED\n",
            stderr: "",
        });
        expect(run("replace-tasks", staged.body, taskInput)).toEqual({
            status: 0,
            stdout: "IMPLEMENTATION_TASKS_REPLACED\n",
            stderr: "",
        });
        expect(durableBody(plan)).toBe("# Plan: Build it\n\n## Problem Statement\n\nBuild it.\n");
        const rendered = readFileSync(staged.body, "utf8");
        expect(rendered.match(/^## Failure Modes$/gm)).toHaveLength(1);
        expect(rendered.match(/^## Implementation Tasks$/gm)).toHaveLength(1);
        expect(rendered).toContain(
            "- [ ] **T1 (P1)** \u2014 storage \u2014 Handle failed writes\n" +
            "  - Surfaced by: plan-eng-review\n" +
            "  - Human effort: ~2h\n" +
            "  - Claude Code effort: ~45min\n" +
            "  - Files: src/storage.ts, test/storage.test.ts\n" +
            "  - Verify: bun test test/storage.test.ts",
        );
        const revision = run("read-revision", staged.body);
        expect(revision.status, revision.stderr).toBe(0);
        const engineeringSnapshot = JSON.parse(revision.stdout);
        expect(engineeringSnapshot.implementationTasks.tasks).toMatchObject([
            {
                id: "T1",
                title: "Handle failed writes",
                effortHuman: "~2h",
                effortCc: "~45min",
            },
        ]);
        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        expect(durableBody(plan)).toBe(rendered);

        const snapshotResult = run("read-published", plan);
        expect(snapshotResult.status, snapshotResult.stderr).toBe(0);
        const snapshot = JSON.parse(snapshotResult.stdout);
        expect(Object.keys(snapshot)).toEqual([
            "planPath",
            "body",
            "planBase",
            "failureModes",
            "engFailureModes",
            "implementationTasks",
            "approvedMockups",
            "proposedDesign",
            "approvedDesignDirection",
        ]);
        expect(Object.keys(engineeringSnapshot)).toEqual(Object.keys(snapshot));
        expect(engineeringSnapshot).toEqual({...snapshot, planPath: staged.body});
        expect(snapshot.planPath).toBe(plan);
        expect(snapshot.body).toBe(rendered);
        expect(snapshot.planBase).toEqual({
            title: "Build it",
            supersedes: null,
            restorePoint: null,
            sections: {
                problemStatement: "Build it.",
                motivation: null,
                constraints: null,
                narrowestWedge: null,
                nonGoals: null,
                premises: null,
                approachesConsidered: null,
                recommendedApproach: null,
                risksAndDrawbacks: null,
                dependencies: null,
                openQuestions: null,
                successCriteria: null,
                distributionPlan: null,
                nextSteps: null,
            },
            independentReviewEvidence: null,
            reviewerConcerns: null,
        });
        expect(snapshot.failureModes[0]).toMatchObject({
            codePath: "create",
            logged: "partial",
        });
        expect(snapshot.engFailureModes).toBeNull();
        expect(snapshot.implementationTasks.tasks[0].id).toBe("T1");
        expect(snapshot.approvedMockups).toEqual([]);
        expect(snapshot.proposedDesign).toBeNull();
        expect(snapshot.approvedDesignDirection).toBeNull();
        expect(snapshotResult.stdout.endsWith("\n")).toBe(true);
    });

    test("preserves literal pipes in task list fields through publication", () => {
        const {plan, root} = fixture();
        const {body} = stageRevision(plan);
        const input = join(root, "tasks.json");
        const task = {
            checked: false, priority: "P1", component: "cache | store", title: "Read A | B",
            surfacedBy: "plan-review \u2014 A | B", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/a|b.ts"], verify: "Check A | B.",
        };
        writeFileSync(input, JSON.stringify({tasks: [task], placeholder: null}));
        const result = run("replace-tasks", body, input);
        expect(result.status, result.stderr).toBe(0);
        expect(run("publish-revision", plan, body).status).toBe(0);
        expect(JSON.parse(run("read-published", plan).stdout).implementationTasks.tasks).toEqual([{id: "T1", ...task}]);
    });

    test("replaces the engineering review failure-mode node as a whole and removes it for an empty input", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan);
        const input = join(root, "eng-failure-modes.json");
        const rows = [
            {codePath: "create", failure: "Storage times out", test: "yes", errorHandling: "yes", userSees: "clear"},
            {codePath: "sync", failure: "Stale cache is served", test: "no", errorHandling: "no", userSees: "silent"},
        ];
        writeFileSync(input, `${JSON.stringify(rows)}\n`);

        expect(run("replace-eng-failure-modes", staged.body, input)).toEqual({
            status: 0,
            stdout: "ENG_FAILURE_MODES_REPLACED\n",
            stderr: "",
        });
        const written = JSON.parse(run("read-revision", staged.body).stdout);
        expect(written.engFailureModes).toEqual(rows);
        expect(written.body).toContain(
            "## Eng Review Failure Modes\n\n" +
            "| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |\n" +
            "|-----------|-------------------|-------|-----------------|-----------|\n" +
            "| create | Storage times out | yes | yes | clear |\n" +
            "| sync | Stale cache is served | no | no | silent |",
        );

        writeFileSync(input, `${JSON.stringify(rows.slice(1))}\n`);
        expect(run("replace-eng-failure-modes", staged.body, input).status).toBe(0);
        const rerun = JSON.parse(run("read-revision", staged.body).stdout);
        expect(rerun.engFailureModes).toEqual(rows.slice(1));
        expect(rerun.body.match(/^## Eng Review Failure Modes$/gm)).toHaveLength(1);

        writeFileSync(input, "[]\n");
        expect(run("replace-eng-failure-modes", staged.body, input).status).toBe(0);
        const removed = JSON.parse(run("read-revision", staged.body).stdout);
        expect(removed.engFailureModes).toBeNull();
        expect(removed.body).toBe("# Plan: Build it\n\n## Problem Statement\n\nBuild it.\n");
        expect(durableBody(plan)).toBe("# Plan: Build it\n\n## Problem Statement\n\nBuild it.\n");
    });

    test("removes the failure-mode node when the input array is empty", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan);
        const input = join(root, "failure-modes.json");
        writeFileSync(input, `${JSON.stringify([{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
            logged: "partial",
        }])}\n`);
        expect(run("replace-failure-modes", staged.body, input).status).toBe(0);
        expect(JSON.parse(run("read-revision", staged.body).stdout).failureModes).toHaveLength(1);

        writeFileSync(input, "[]\n");
        expect(run("replace-failure-modes", staged.body, input)).toEqual({
            status: 0,
            stdout: "FAILURE_MODES_REPLACED\n",
            stderr: "",
        });
        const removed = JSON.parse(run("read-revision", staged.body).stdout);
        expect(removed.failureModes).toBeNull();
        expect(removed.body).toBe("# Plan: Build it\n\n## Problem Statement\n\nBuild it.\n");
    });

    test("rejects malformed semantic JSON without changing staged or durable Plan bytes", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan);
        const input = join(root, "invalid-semantic-input.json");
        const cases = [
            {
                command: "replace-base",
                value: {},
                error: "expected only supersedes, restorePoint, sections, independentReviewEvidence",
            },
            {
                command: "replace-base",
                value: {
                    supersedes: null,
                    restorePoint: null,
                    sections: {
                        problemStatement: "Body.\n\n## Injected\nInvalid.",
                        motivation: null,
                        constraints: null,
                        narrowestWedge: null,
                        nonGoals: null,
                        premises: null,
                        approachesConsidered: null,
                        recommendedApproach: null,
                        risksAndDrawbacks: null,
                        dependencies: null,
                        openQuestions: null,
                        successCriteria: null,
                        distributionPlan: null,
                        nextSteps: null,
                    },
                    independentReviewEvidence: null,
                },
                error: "cannot contain a first- or second-level heading",
            },
            {
                command: "replace-failure-modes",
                value: {},
                error: "expected array",
            },
            {
                command: "replace-eng-failure-modes",
                value: {},
                error: "expected array",
            },
            {
                command: "replace-eng-failure-modes",
                value: [{codePath: "create", failure: "Fails", test: "yes", errorHandling: "yes"}],
                error: "expected only codePath, failure, test, errorHandling, userSees",
            },
            {
                command: "replace-eng-failure-modes",
                value: [{codePath: "create", failure: "Fails", test: "partial", errorHandling: "yes", userSees: "clear"}],
                error: "invalid test value",
            },
            {
                command: "replace-eng-failure-modes",
                value: [{codePath: "create", failure: "Fails", test: "yes", errorHandling: "maybe", userSees: "clear"}],
                error: "invalid errorHandling value",
            },
            {
                command: "replace-eng-failure-modes",
                value: [{codePath: "create", failure: "Fails", test: "yes", errorHandling: "yes", userSees: "loud"}],
                error: "invalid userSees value",
            },
            {
                command: "replace-eng-failure-modes",
                value: [{codePath: "create|update", failure: "Fails", test: "yes", errorHandling: "yes", userSees: "clear"}],
                error: "must be one non-empty Markdown table cell",
            },
            {
                command: "replace-failure-modes",
                value: [{
                    codePath: "create",
                    failure: "Fails",
                    rescued: "yes",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                }],
                error: "expected only codePath, failure, rescued, rescueAction, userSees, test, logged",
            },
            {
                command: "replace-failure-modes",
                value: [{
                    codePath: "create",
                    failure: "Fails",
                    rescued: "maybe",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                    logged: "partial",
                }],
                error: "invalid rescued value",
            },
            {
                command: "replace-failure-modes",
                value: [{
                    codePath: "create",
                    failure: "Fails",
                    rescued: "yes",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                    logged: "maybe",
                }],
                error: "invalid logged value",
            },
            {
                command: "replace-failure-modes",
                value: [{
                    codePath: "create",
                    failure: "Fails",
                    rescued: "yes",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                    logged: "partial",
                    extra: "unknown",
                }],
                error: "expected only codePath, failure, rescued, rescueAction, userSees, test, logged",
            },
            {
                command: "replace-failure-modes",
                value: [{
                    codePath: "create|update",
                    failure: "Fails",
                    rescued: "yes",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                    logged: "partial",
                }],
                error: "must be one non-empty Markdown table cell",
            },
            {
                command: "replace-tasks",
                value: [],
                error: "expected object",
            },
            {
                command: "replace-tasks",
                value: {tasks: [], placeholder: null, extra: true},
                error: "expected only tasks, placeholder",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P0",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "~15min",
                    effortCc: "~10min",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 has invalid fields",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "~15min",
                    effortCc: "~10min",
                    files: [],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 requires files",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "S",
                    effortCc: "~10min",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 has invalid fields",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "~1.5h",
                    effortCc: "~10min",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 has invalid fields",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "~15min",
                    effortCc: "~0h",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 has invalid fields",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "~2h",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: null},
                error: "expected only",
            },
            {
                command: "replace-tasks",
                value: {tasks: [], placeholder: null},
                error: "requires tasks or one placeholder",
            },
            {
                command: "replace-tasks",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    effortHuman: "~15min",
                    effortCc: "~10min",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: "No tasks."},
                error: "requires tasks or one placeholder",
            },
        ];
        const durableBefore = durableBody(plan);
        for (const entry of cases) {
            writeFileSync(input, `${JSON.stringify(entry.value)}\n`);
            const stagedBefore = readFileSync(staged.body, "utf8");
            const result = run(entry.command, staged.body, input);
            expect(result.status, entry.command).toBe(2);
            expect(result.stderr, entry.command).toContain(entry.error);
            expect(readFileSync(staged.body, "utf8"), entry.command).toBe(stagedBefore);
        }
        expect(durableBody(plan)).toBe(durableBefore);
    });

    test("preserves concurrent base and tail staged writes", async () => {
        const fx = fixture();
        const staged = stageRevision(fx.plan);
        const baseInput = join(fx.root, "plan-base.json");
        const failureInput = join(fx.root, "failure-modes.json");
        writeFileSync(baseInput, `${JSON.stringify({
            supersedes: null,
            restorePoint: null,
            sections: {
                problemStatement: "Build the concurrent behavior.",
                motivation: null,
                constraints: null,
                narrowestWedge: null,
                nonGoals: null,
                premises: null,
                approachesConsidered: null,
                recommendedApproach: "Serialize every staged writer.",
                risksAndDrawbacks: null,
                dependencies: null,
                openQuestions: null,
                successCriteria: null,
                distributionPlan: null,
                nextSteps: null,
            },
            independentReviewEvidence: null,
        })}\n`);
        writeFileSync(failureInput, `${JSON.stringify([{
            codePath: "create",
            failure: "Concurrent write fails",
            rescued: "yes",
            rescueAction: "Keep both staged changes",
            userSees: "The complete revision",
            test: "concurrent writer test",
            logged: "yes",
        }])}\n`);
        const options = {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe" as const,
            stderr: "pipe" as const,
        };
        const children = [
            ["replace-base", baseInput],
            ["replace-failure-modes", failureInput],
        ].map(([command, input]) => Bun.spawn([
            process.execPath,
            CLI,
            command!,
            staged.body,
            input!,
        ], options));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));

        expect(results).toEqual([
            {exitCode: 0, stdout: "PLAN_BASE_REPLACED\n", stderr: ""},
            {exitCode: 0, stdout: "FAILURE_MODES_REPLACED\n", stderr: ""},
        ]);
        const read = run("read-revision", staged.body);
        expect(read.status, read.stderr).toBe(0);
        const concurrentSnapshot = JSON.parse(read.stdout);
        expect(concurrentSnapshot.planBase.sections).toMatchObject({
            problemStatement: "Build the concurrent behavior.",
            recommendedApproach: "Serialize every staged writer.",
        });
        expect(concurrentSnapshot.failureModes).toHaveLength(1);
        expect(planBody(fx.dir, fx.plan)).toBe("# Plan: Build it\n\n## Problem Statement\n\nBuild it.\n");
    });

    test("publishes the report last and leaves the independent CASE outside the Plan", () => {
        const {dir, plan, repo, home} = fixture();
        const casePath = plan.replace("parax-plan:", "parax-case:");
        const scenario = "### S1: Build it\nGiven valid input\nWhen it runs\nThen it returns HTTP 200\n";
        expect(handoffCase(repo, plan, scenario, home)?.path).toBe(casePath);
        const current = durableBody(plan);
        const report = join(dir, "review.md");
        writeFileSync(report, `Case artifact: ${casePath}\n`);
        const staged = stageRevision(plan);

        expect(run("replace-review-report", staged.body, report)).toEqual({
            status: 0,
            stdout: "REVIEW_REPORT_REPLACED\n",
            stderr: "",
        });
        expect(durableBody(plan)).toBe(current);
        expect(readFileSync(staged.body, "utf8")).not.toContain("## PARAX CASE REPORT");

        expect(run("publish-revision", plan, staged.body).status).toBe(0);
        const published = run("read-published", plan);
        expect(published.status, published.stderr).toBe(0);
        const snapshot = JSON.parse(published.stdout);
        expect((snapshot.body.match(/^## .+$/gm) ?? []).at(-1)).toBe("## PARAX REVIEW REPORT");
        expect(snapshot).not.toHaveProperty("caseReport");
        expect(snapshot.body).toContain(`Case artifact: ${casePath}`);
        expect(snapshot.body).not.toContain("### S1: Build it");
        expect(handoffCase(repo, plan, undefined, home)?.body).toBe(scenario);
    });

    test("rejects an empty staged Plan revision without changing the selected Plan", () => {
        const {plan} = fixture();
        const before = durableBody(plan);
        const staged = stageRevision(plan, "  \n\t\n");

        const result = run("publish-revision", plan, staged.body);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("Plan artifact cannot be empty");
        expect(durableBody(plan)).toBe(before);
        expect(readFileSync(staged.body, "utf8")).toBe("  \n\t\n");
    });

    test("rejects an empty review report without changing the revision", () => {
        const {dir, plan} = fixture();
        const before = durableBody(plan);
        const reviewed = `${before}\n## PARAX REVIEW REPORT\n\nExisting findings.\n`;
        const revision = stageRevision(plan, reviewed);
        const report = join(dir, "empty-report.md");
        for (const content of ["", "  \n"]) {
            writeFileSync(report, content);
            const result = run("replace-review-report", revision.body, report);
            expect(result.status).toBe(2);
            expect(result.stderr).toContain("PARAX REVIEW REPORT cannot be empty");
            expect(readFileSync(revision.body, "utf8")).toBe(reviewed);
        }
        expect(durableBody(plan)).toBe(before);
    });
});
