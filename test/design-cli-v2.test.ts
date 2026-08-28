/**
 * @fileoverview 验证设计 CLI 的运行、看板和设计系统产物合同
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

/**
 * 创建隔离的设计 CLI 夹具
 * @returns 夹具路径和环境变量
 */
function fixture(): {root: string; stateRoot: string; env: Record<string, string>} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-v2-"));
    roots.push(root);
    return {
        root,
        stateRoot: join(root, "state"),
        env: {
            ...process.env,
            HOME: join(root, "home"),
            PARAX_STATE_ROOT: join(root, "state"),
            SLUG: "owner-repo",
        },
    };
}

/**
 * 运行设计 CLI
 * @param fx 设计夹具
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
 * @param fx 设计夹具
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

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design CLI v2", () => {
    test("creates standalone runs only with an exact kind and input descriptor", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Dashboard",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Explore a compact dashboard",
            DESIGN_RUN_ID: "standalone-shotgun",
        });
        expect(created.session).toMatchObject({
            version: 2,
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            plan: null,
        });

        const rejected = run(fx, ["run", "create"], {
            DESIGN_SCREEN: "Missing input",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_RUN_ID: "missing-input",
        });
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr).toMatch(/DESIGN_INPUT/i);
    });

    test("keeps the current plan-bound invocation backward compatible", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Checkout",
            DESIGN_BRANCH: "feature/checkout",
            DESIGN_PLAN: "tester-main-plan.md",
            DESIGN_RUN_ID: "plan-review-run",
        });
        expect(created.session).toMatchObject({
            kind: "plan-review",
            input: {type: "plan", value: "tester-main-plan.md"},
            plan: "tester-main-plan.md",
        });
    });

    test("lists and shows validated identities without selecting the newest run", () => {
        const fx = fixture();
        for (const [id, screen] of [["first-run", "First"], ["second-run", "Second"]] as const) {
            json(fx, ["run", "create"], {
                DESIGN_SCREEN: screen,
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "consultation",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: `${screen} direction`,
                DESIGN_RUN_ID: id,
            });
        }
        const listed = json(fx, ["run", "list"]) as {runs: Array<{session: {runId: string}}>};
        expect(listed.runs.map((item) => item.session.runId)).toEqual(["first-run", "second-run"]);
        const shown = json(fx, ["run", "show"], {DESIGN_RUN_ID: "first-run"});
        expect(shown.session).toMatchObject({runId: "first-run", screen: "First"});
        const missing = run(fx, ["run", "show"], {DESIGN_RUN_ID: "not-present"});
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr).toMatch(/not found/i);
    });

    test("reuses an identical board render and rejects a changed explicit revision", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Dashboard",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Explore dashboard directions",
            DESIGN_RUN_ID: "repeatable-board",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "variant.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });

        const first = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Dashboard directions",
        });
        const html = first.html as string;
        const metadataPath = join(runDir, "design-board.json");
        const htmlBefore = readFileSync(html, "utf8");
        const metadataBefore = readFileSync(metadataPath, "utf8");
        const repeated = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Dashboard directions",
        });
        expect(repeated).toEqual(first);
        expect(readFileSync(html, "utf8")).toBe(htmlBefore);
        expect(readFileSync(metadataPath, "utf8")).toBe(metadataBefore);

        const conflict = run(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_REVISION: String(first.revision),
            DESIGN_TITLE: "Changed title",
        });
        expect(conflict.exitCode).toBe(1);
        expect(conflict.stderr).toMatch(/board.*conflict/i);
    });

    test("checks and writes DESIGN.md through an exact approved run", () => {
        const fx = fixture();
        const target = join(fx.root, "DESIGN.md");
        expect(json(fx, ["system", "check"])).toEqual({
            status: "missing",
            target,
        });

        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Design system",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "consultation",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Define the project system",
            DESIGN_RUN_ID: "consultation-system",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "approved.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });
        json(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "A",
            DESIGN_DIRECTION: "Use A",
            DESIGN_APPROVED_AT: "2026-08-24T10:00:00.000Z",
            DESIGN_TASTE_EVIDENCE: JSON.stringify({
                fonts: {approved: ["Inter"], rejected: []},
                colors: {approved: ["slate"], rejected: []},
                layouts: {approved: ["structured grid"], rejected: []},
                aesthetics: {approved: ["quiet utility"], rejected: []},
            }),
        });

        const staged = join(fx.root, "staged-design.md");
        writeFileSync(staged, design("CLI Project"));
        expect(json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: runDir,
        })).toMatchObject({changed: true, approvalRunId: "consultation-system"});
        expect(readFileSync(target, "utf8")).toBe(design("CLI Project"));
        expect(json(fx, ["system", "check"])).toMatchObject({status: "canonical"});

        const bypassTarget = join(fx.root, "bypass", "DESIGN.md");
        const bypass = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_TARGET: bypassTarget,
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: runDir,
        });
        expect(bypass.exitCode).toBe(1);
        expect(bypass.stderr).toContain("DESIGN_SYSTEM_TARGET is only supported for system check");
        expect(existsSync(bypassTarget)).toBe(false);
    });
});
