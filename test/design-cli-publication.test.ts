/**
 * @fileoverview 验证设计 CLI 的运行记录和设计系统发布
 */
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

/**
 * 创建隔离的设计 CLI 测试环境
 * @returns 测试环境的路径和环境变量
 */
function fixture(): {root: string; stateRoot: string; env: Record<string, string>} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-publication-"));
    roots.push(root);
    for (const directory of ["home", "tmp", "state/tmp"]) {
        mkdirSync(join(root, directory), {recursive: true});
    }
    return {
        root,
        stateRoot: join(root, "state"),
        env: {
            ...process.env,
            HOME: join(root, "home"),
            TMPDIR: join(root, "tmp"),
            PARAX_STATE_ROOT: join(root, "state"),
            SLUG: "owner-repo",
            PARAX_PROJECT_SLUG: "owner-repo",
        },
    };
}

/**
 * 运行设计 CLI
 * @param fx 设计的测试环境
 * @param args CLI 参数
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function run(fx: ReturnType<typeof fixture>, args: string[], env: Record<string, string> = {}) {
    const child = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: fx.root,
        env: {...fx.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 运行设计 CLI 并解析成功 JSON
 * @param fx 设计的测试环境
 * @param args CLI 参数
 * @param env 环境变量覆盖值
 * @returns JSON 对象
 */
function json(fx: ReturnType<typeof fixture>, args: string[], env: Record<string, string> = {}): Record<string, unknown> {
    const value = run(fx, args, env);
    expect(value.exitCode, `${value.stdout}\n${value.stderr}`).toBe(0);
    return JSON.parse(value.stdout) as Record<string, unknown>;
}

/**
 * 通过 CLI 写入并回读准确设计目录的批准记录
 * @param fx 设计的测试环境
 * @returns 已批准的设计目录
 */
function approvedDirectory(fx: ReturnType<typeof fixture>): string {
    const initialized = Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.root], {
        cwd: fx.root,
        env: fx.env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
    const designDir = join(fx.stateRoot, "projects/owner-repo/designs/design-system-20260824");
    mkdirSync(designDir, {recursive: true});
    writeFileSync(join(designDir, "variant-A.png"), TINY_PNG);
    const input = join(fx.stateRoot, "tmp", "approval.json");
    writeFileSync(input, `${JSON.stringify({
        approved_variant: "A",
        feedback: "Use the confirmed system",
        screen: "Design system",
    })}\n`);
    const approved = json(fx, ["approval", "write", designDir, input]);
    expect(Object.keys(approved).sort()).toEqual(["approved_variant", "branch", "date", "feedback", "screen"]);
    expect(approved).toMatchObject({
        approved_variant: "A",
        feedback: "Use the confirmed system",
        screen: "Design system",
        branch: "main",
    });
    expect(new Date(approved.date as string).toISOString()).toBe(approved.date as string);
    expect(json(fx, ["approval", "read", designDir])).toEqual(approved);
    return designDir;
}

/**
 * 构建规范设计系统正文
 * @param project 项目名称
 * @returns 设计系统 Markdown
 */
function design(project: string): string {
    return [
        `# Design System — ${project}`,
        "",
        "## Product Context",
        "- **What this is:** Local dashboard",
        "",
        "## Aesthetic Direction",
        "- **Direction:** Industrial/Utilitarian",
        "",
        "## Typography",
        "- **Display/Hero:** Satoshi",
        "",
        "## Color",
        "- **Primary:** #0F766E",
        "",
        "## Spacing",
        "- **Base unit:** 4px",
        "",
        "## Layout",
        "- **Grid:** 12 columns",
        "",
        "## Motion",
        "- **Approach:** Minimal-functional",
        "",
        "## Decisions Log",
        "| Date | Decision | Rationale |",
        "|------|----------|-----------|",
        "| 2026-08-24 | Initial system | Approved consultation |",
        "",
    ].join("\n");
}

/**
 * 构建设计系统临时语义输入
 * @param project 项目名称
 * @returns 闭合语义输入
 */
function designInput(project: string): Record<string, unknown> {
    return {
        project,
        product_context: "- **What this is:** Local dashboard",
        aesthetic_direction: "- **Direction:** Industrial/Utilitarian",
        typography: "- **Display/Hero:** Satoshi",
        color: "- **Primary:** #0F766E",
        spacing: "- **Base unit:** 4px",
        layout: "- **Grid:** 12 columns",
        motion: "- **Approach:** Minimal-functional",
        decision: {
            date: "2026-08-24",
            decision: "Initial system",
            rationale: "Approved consultation",
        },
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design CLI publication", () => {
    test("prepares, writes, reads and lists the selected finalized page", () => {
        const fx = fixture();
        const approved = approvedDirectory(fx);
        const approvals = json(fx, ["approval", "list"]) as {approvals: Array<{designDir: string}>};
        expect(approvals.approvals.map((item) => item.designDir)).toEqual([approved]);
        const prepared = json(fx, ["finalized", "prepare", "dashboard"]);
        const designDir = prepared.designDir as string;
        const input = join(fx.root, "input.json");
        const staged = join(fx.root, "page.jsx");
        writeFileSync(staged, "export default function Page() { return <main>Actual page</main>; }");
        writeFileSync(input, JSON.stringify({
            source_mockup: join(approved, "variant-A.png"), source_plan: null,
            mode: "approved-mockup", pretext_tier: "Simple layout", framework: "react", iterations: 2, screen: "dashboard",
        }));
        const written = json(fx, ["finalized", "write", designDir, input, staged]);
        expect(written.metadata).toMatchObject({
            mode: "approved-mockup", html_file: join(designDir, "finalized.jsx"), branch: "main", iterations: 2,
        });
        expect(written.content).toBe(readFileSync(staged, "utf8"));
        expect(json(fx, ["finalized", "read", designDir])).toEqual(written);
        expect(json(fx, ["finalized", "list"])).toEqual({finalized: [{designDir, metadata: written.metadata, mtimeMs: statSync(join(designDir, "finalized.jsx")).mtimeMs}]});
        writeFileSync(join(designDir, "finalized.jsx"), "export default function Page() { return <main>User edit</main>; }");
        expect(json(fx, ["finalized", "read", designDir]).content).toContain("User edit");
        const outside = run(fx, ["finalized", "read", join(fx.root, "designs/dashboard-20260923")]);
        expect(outside.exitCode).toBe(1);
        expect(outside.stderr).toContain("exact project design directory");
        projectRows(join(fx.stateRoot, "projects/owner-repo"), "UPDATE parax_designs SET meta_json = '{}' WHERE kind = 'finalized'");
        expect(run(fx, ["finalized", "read", designDir]).exitCode).toBe(1);
        expect(run(fx, ["finalized", "list"]).exitCode).toBe(1);
    });

    test("orders approval records by update time and reports damaged siblings", () => {
        const fx = fixture();
        const first = approvedDirectory(fx);
        const second = join(dirname(first), "zeta-20260824");
        mkdirSync(second);
        const project = join(fx.stateRoot, "projects/owner-repo");
        writeFileSync(join(second, "variant-A.png"), TINY_PNG);
        json(fx, ["approval", "write", second, join(fx.stateRoot, "tmp/approval.json")]);
        /**
         * 设置两条批准的更新时间并核对排序
         * @param time 第二条记录的更新时间
         * @param expected 预期目录顺序
         */
        const checkOrder = (time: number, expected: string[]) => {
            projectRows(project, "UPDATE parax_designs SET updated_at = CASE run_key WHEN 'zeta-20260824' THEN ? ELSE ? END",
                new Date(time * 1000).toISOString(), new Date(100000).toISOString());
            const listed = json(fx, ["approval", "list"]).approvals as {designDir: string; mtimeMs: number}[];
            expect(listed.map(({designDir, mtimeMs}) => [designDir, mtimeMs])).toEqual(
                expected.map((dir) => [dir, (dir === first ? 100 : time) * 1000]),
            );
        };
        checkOrder(50, [first, second]);
        checkOrder(100, [second, first]);
        projectRows(project, "UPDATE parax_designs SET meta_json = '{}' WHERE run_key = 'zeta-20260824'");
        const mixed = run(fx, ["approval", "list"]);
        expect(mixed.exitCode).toBe(0);
        expect(mixed.stderr).toContain(second);
        expect(JSON.parse(mixed.stdout).approvals.map((row: {designDir: string}) => row.designDir)).toEqual([first]);
        projectRows(project, "UPDATE parax_designs SET meta_json = '{}'");
        expect(run(fx, ["approval", "list"]).exitCode).toBe(1);
    });

    test("uses the selected project for both approval and root system publication", () => {
        const fx = fixture();
        const dir = approvedDirectory(fx);
        const staged = join(fx.root, "input.json");
        writeFileSync(staged, JSON.stringify(designInput("Project")));
        const env = {PARAX_PROJECT_SLUG: "other", DESIGN_APPROVAL_RUN_DIR: dir, DESIGN_SYSTEM_STAGED: staged};
        for (const args of [["approval", "read", dir], ["system", "write"], ["finalized", "read", dir],
            ["compare", "--images", join(dir, "variant-A.png"), "--output", join(dir, "design-board.html")]]) {
            const rejected = run(fx, args, env);
            expect(rejected.exitCode).toBe(1);
            expect(rejected.stderr).toContain("exact project design directory");
        }
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        const invalid = run(fx, ["approval", "list"], {PARAX_PROJECT_SLUG: "../other"});
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr).toContain("invalid project slug");
    });

    test("records HEAD for approval and finalized writes from a detached checkout", () => {
        const fx = fixture();
        const dir = approvedDirectory(fx);
        const repo = join(fx.root, "detached");
        expect(Bun.spawnSync(["git", "clone", "-q", "--shared", "--no-checkout", ROOT, repo]).exitCode).toBe(0);
        expect(Bun.spawnSync(["git", "-C", repo, "checkout", "-q", "--detach", "HEAD"]).exitCode).toBe(0);
        fx.root = repo;
        expect(json(fx, ["approval", "write", dir, join(fx.stateRoot, "tmp/approval.json")]).branch).toBe("HEAD");
        const designDir = json(fx, ["finalized", "prepare", "detached"]).designDir as string;
        const input = join(fx.stateRoot, "tmp/input.json");
        const staged = join(fx.stateRoot, "tmp/page.html");
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null, mode: "freeform", framework: "vanilla",
            screen: "detached", iterations: 0, pretext_tier: "Simple layout"}));
        writeFileSync(staged, "<main>Detached</main>");
        expect(json(fx, ["finalized", "write", designDir, input, staged]).metadata).toMatchObject({branch: "HEAD"});
    });

    test("checks and writes DESIGN.md through the exact five-field approval", () => {
        const fx = fixture();
        const target = join(fx.root, "DESIGN.md");
        expect(json(fx, ["system", "check"])).toEqual({
            status: "missing",
            target,
        });

        const designDir = approvedDirectory(fx);

        const staged = join(fx.root, "staged-design.json");
        writeFileSync(staged, `${JSON.stringify(designInput("CLI Project"), null, 2)}\n`);
        expect(json(fx, ["system", "render"], {
            DESIGN_SYSTEM_STAGED: staged,
        })).toMatchObject({
            status: "preview",
            target,
            project: "CLI Project",
            content: design("CLI Project"),
        });
        expect(existsSync(target)).toBe(false);
        expect(json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: designDir,
        })).toEqual({
            changed: true,
            approvalMode: "run",
        });
        expect(readFileSync(target, "utf8")).toBe(design("CLI Project"));
        expect(json(fx, ["system", "check"])).toEqual({
            status: "canonical",
            target,
            project: "CLI Project",
            content: design("CLI Project"),
            sections: {
                product_context: "- **What this is:** Local dashboard",
                aesthetic_direction: "- **Direction:** Industrial/Utilitarian",
                typography: "- **Display/Hero:** Satoshi",
                color: "- **Primary:** #0F766E",
                spacing: "- **Base unit:** 4px",
                layout: "- **Grid:** 12 columns",
                motion: "- **Approach:** Minimal-functional",
                decisions_log: [
                    "| Date | Decision | Rationale |",
                    "|------|----------|-----------|",
                    "| 2026-08-24 | Initial system | Approved consultation |",
                ].join("\n"),
            },
        });

        const before = readFileSync(target, "utf8");
        const validInput = `${JSON.stringify(designInput("CLI Project"), null, 2)}\n`;
        const malformedInputs: Array<string | Buffer> = [
            `${validInput.slice(0, -1)}\0\n`,
            Buffer.from([0xff, 0x0a]),
            "{invalid}\n",
            `${JSON.stringify({...designInput("CLI Project"), extra: true})}\n`,
        ];
        for (const [index, content] of malformedInputs.entries()) {
            const path = join(fx.root, `invalid-design-${index}.json`);
            writeFileSync(path, content);
            const result = run(fx, ["system", "write"], {
                DESIGN_SYSTEM_STAGED: path,
                DESIGN_APPROVAL_RUN_DIR: designDir,
            });
            expect(result.exitCode).toBe(1);
            expect(result.stdout).toBe("");
            expect(readFileSync(target, "utf8")).toBe(before);
        }
        const linked = join(fx.root, "linked-design.json");
        symlinkSync(staged, linked);
        const linkedResult = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: linked,
            DESIGN_APPROVAL_RUN_DIR: designDir,
        });
        expect(linkedResult.exitCode).toBe(1);
        expect(linkedResult.stdout).toBe("");
        expect(linkedResult.stderr).toMatch(/regular file/i);

        writeFileSync(target, "corrupt\n");
        const invalidCheck = run(fx, ["system", "check"]);
        expect(invalidCheck.exitCode).toBe(1);
        expect(invalidCheck.stdout).toBe("");
        expect(invalidCheck.stderr).toMatch(/invalid DESIGN\.md/i);
        expect(readFileSync(target, "utf8")).toBe("corrupt\n");
    });

    test("publishes the confirmed preview with complete decision history", () => {
        const fx = fixture();
        const designDir = approvedDirectory(fx);
        const staged = join(fx.root, "design-input.json");
        writeFileSync(staged, `${JSON.stringify(designInput("Initial Project"), null, 2)}\n`);
        json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: designDir,
        });
        writeFileSync(staged, `${JSON.stringify({
            ...designInput("Initial Project"),
            color: "- **Primary:** #164E63",
            decision: {date: "2026-08-25", decision: "Updated system", rationale: "Confirmed preview"},
        }, null, 2)}\n`);
        const preview = json(fx, ["system", "render"], {DESIGN_SYSTEM_STAGED: staged});
        expect(preview.content).toContain("Initial system | Approved consultation");
        expect(preview.content).toContain("Updated system | Confirmed preview");
        const written = json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: designDir,
        });
        expect(written).toEqual({changed: true, approvalMode: "run"});
        const checked = json(fx, ["system", "check"]);
        expect(checked).toEqual({
            status: "canonical",
            target: preview.target,
            project: preview.project,
            content: preview.content,
            sections: preview.sections,
        });
        expect(readFileSync(join(fx.root, "DESIGN.md"), "utf8")).toBe(preview.content as string);
    });

    test("preserves the document on malformed approval, missing PNG, and conflicting modes", () => {
        const fx = fixture();
        const designDir = approvedDirectory(fx);
        const staged = join(fx.root, "design-input.json");
        writeFileSync(staged, `${JSON.stringify(designInput("Protected Project"), null, 2)}\n`);
        json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: designDir,
        });
        const target = join(fx.root, "DESIGN.md");
        const before = readFileSync(target, "utf8");
        const project = join(fx.stateRoot, "projects/owner-repo");
        /**
         * 读取当前项目的批准记录原文
         */
        const stored = () => projectRows(project, "SELECT meta_json FROM parax_designs WHERE kind = 'approval'")[0]!.meta_json as string;
        const approval = stored();
        const env = {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: designDir,
        };
        const both = run(fx, ["system", "write"], {...env, DESIGN_SYSTEM_TEXT_APPROVED: "true"});
        expect(both.exitCode).toBe(1);
        expect(both.stdout).toBe("");
        expect(both.stderr).toMatch(/exactly one run or text approval mode/i);
        expect(readFileSync(target, "utf8")).toBe(before);

        projectRows(project, "UPDATE parax_designs SET meta_json = ? WHERE kind = 'approval'", "{}\n");
        const malformed = run(fx, ["system", "write"], env);
        expect(malformed.exitCode).toBe(1);
        expect(malformed.stdout).toBe("");
        expect(malformed.stderr).toMatch(/invalid design approval/i);
        expect(stored()).toBe("{}\n");
        expect(readFileSync(target, "utf8")).toBe(before);

        projectRows(project, "UPDATE parax_designs SET meta_json = ? WHERE kind = 'approval'", approval);
        rmSync(join(designDir, "variant-A.png"));
        const missing = run(fx, ["system", "write"], env);
        expect(missing.exitCode).toBe(1);
        expect(missing.stdout).toBe("");
        expect(missing.stderr).toMatch(/ENOENT|image/i);
        expect(stored()).toBe(approval);
        expect(readFileSync(target, "utf8")).toBe(before);
    });

    test("publishes a text-only approved Design system through the typed writer", () => {
        const fx = fixture();
        const staged = join(fx.root, "text-approved-design.json");
        writeFileSync(staged, `${JSON.stringify(designInput("Text Project"), null, 2)}\n`);

        const target = join(fx.root, "DESIGN.md");
        expect(existsSync(target)).toBe(false);
        const refused = run(fx, ["system", "write"], {DESIGN_SYSTEM_STAGED: staged});
        expect(refused.exitCode).toBe(1);
        expect(refused.stderr).toMatch(/exactly one run or text approval mode/i);
        expect(existsSync(target)).toBe(false);
        const written = json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_SYSTEM_TEXT_APPROVED: "true",
        });
        expect(written).toEqual({
            changed: true,
            approvalMode: "text",
        });
        expect(readFileSync(join(fx.root, "DESIGN.md"), "utf8")).toBe(
            design("Text Project"),
        );

        const missing = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
        });
        expect(missing.exitCode).toBe(1);
        expect(missing.stdout).toBe("");
        expect(missing.stderr).toMatch(/exactly one run or text approval mode/i);
        const malformed = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_SYSTEM_TEXT_APPROVED: "yes",
        });
        expect(malformed.exitCode).toBe(1);
        expect(malformed.stdout).toBe("");
        expect(malformed.stderr).toContain("DESIGN_SYSTEM_TEXT_APPROVED must be true");
    });

    test("keeps the approved image direction across text, image and HTML Plan revisions", () => {
        const fx = fixture();
        const dir = approvedDirectory(fx);
        const plan = publishCasePlan(ROOT, fx.root, fx.env, "Keep the queue visible.", "Show the selected sample.");
        /**
         * 在同一项目中运行正式 Plan 修订命令
         * @param args 子命令及参数
         */
        const runPlan = (...args: string[]) => {
            const child = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-plan.ts"), ...args], {cwd: fx.root, env: fx.env});
            expect(child.exitCode, child.stderr.toString()).toBe(0);
            return child.stdout.toString();
        };
        const baseline = JSON.parse(runPlan("read-published", plan));
        expect(baseline.approvedDesignDirection).toBeNull();
        const input = join(fx.stateRoot, "tmp/proposal.json");
        const directionFile = join(fx.stateRoot, "tmp/direction.md");
        const approval = json(fx, ["approval", "read", dir]);
        const direction = `Approved PNG: ${join(dir, `variant-${approval.approved_variant}.png`)}\nConfirmed feedback: ${approval.feedback}\n`;
        writeFileSync(directionFile, direction);
        for (const mode of ["text", "image", "HTML"]) {
            const decision = `Confirm ${mode} proposal`;
            writeFileSync(input, JSON.stringify({...designInput("Queue"), decision: {date: "2026-08-24", decision, rationale: "Keep selection"}}));
            const temp = runPlan("prepare-revision", plan).match(/^PLAN_TEMP=(.+)$/m)![1]!;
            runPlan("replace-design-proposal", temp, input);
            if (mode === "image") {
                runPlan("replace-design-direction", temp, directionFile);
            }
            const draft = JSON.parse(runPlan("read-revision", temp));
            expect(draft.proposedDesign).toContain(decision);
            expect(draft.proposedDesign).toContain("Satoshi");
            const expected = mode === "text" ? null : direction;
            expect(draft.approvedDesignDirection).toBe(expected);
            runPlan("publish-revision", plan, temp);
            expect(JSON.parse(runPlan("read-published", plan))).toMatchObject({
                planPath: plan, planBase: baseline.planBase, proposedDesign: draft.proposedDesign,
                approvedDesignDirection: expected, approvedMockups: baseline.approvedMockups,
            });
        }
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        expect(existsSync(join(fx.root, "CLAUDE.md"))).toBe(false);
    });
});
