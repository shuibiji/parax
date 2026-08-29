/**
 * @fileoverview 验证设计产物命令的解析、生命周期和品味记录
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {parseDesignArgv} from "../bin/parax-design.ts";
import {readDesignSession, writeDesignFeedback} from "../lib/design-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const dirs: string[] = [];

interface CommandResult {
    status: number | null;
    stdout: string;
    stderr: string;
}

interface Fixture {
    root: string;
    home: string;
    stateRoot: string;
    image: string;
    env: Record<string, string>;
}

/**
 * 创建设计 CLI 隔离夹具
 * @returns 夹具路径和环境变量
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-"));
    dirs.push(root);
    const home = join(root, "home");
    const stateRoot = join(home, ".parax");
    const image = join(root, "generated.png");
    writeFileSync(image, TINY_PNG);
    return {
        root,
        home,
        stateRoot,
        image,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            SLUG: "owner-repo",
        },
    };
}

/**
 * 执行设计 CLI 命令
 * @param fx 设计 CLI 夹具
 * @param args 命令参数
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function run(fx: Fixture, args: string[], env: Record<string, string>): CommandResult {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...fx.env, ...env},
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

/**
 * 解析成功命令的 JSON 输出
 * @param result 子进程结果
 * @returns 解析后的 JSON 对象
 */
function json(result: CommandResult): Record<string, unknown> {
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

/**
 * 构造设计品味证据
 * @param value 字体品味值
 * @returns 品味证据 JSON
 */
function tasteEvidence(value: string): string {
    return JSON.stringify({
        fonts: {approved: [value], rejected: []},
        colors: {approved: ["Emerald"], rejected: []},
        layouts: {approved: ["Dense grid"], rejected: []},
        aesthetics: {approved: ["Industrial"], rejected: []},
    });
}

/**
 * 创建包含已检查图片的设计品味运行
 * @param fx 设计 CLI 夹具
 * @param runId 运行标识
 * @param kind 设计运行类型
 * @returns 运行目录
 */
function createTasteRun(fx: Fixture, runId: string, kind: "consultation" | "shotgun"): string {
    const created = json(run(fx, ["run", "create"], {
        DESIGN_SCREEN: `Taste ${runId}`,
        DESIGN_BRANCH: "main",
        DESIGN_KIND: kind,
        DESIGN_INPUT_TYPE: "description",
        DESIGN_INPUT_VALUE: `Direction ${runId}`,
        DESIGN_RUN_ID: runId,
    }));
    const runDir = String(created["runDir"]);
    json(run(fx, ["image", "import"], {
        DESIGN_RUN_DIR: runDir,
        DESIGN_LABEL: "A",
        DESIGN_IMAGE_PATH: fx.image,
        DESIGN_INSPECTION_STATUS: "pass",
    }));
    json(run(fx, ["board", "render"], {
        DESIGN_RUN_DIR: runDir,
        DESIGN_TITLE: `Taste ${runId}`,
    }));
    return runDir;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("design artifact CLI", () => {
    test("parses every Design command family and rejects unknown actions", () => {
        for (const args of [
            ["run", "create"],
            ["run", "approve"],
            ["run", "list"],
            ["run", "show"],
            ["image", "import"],
            ["feedback", "pending"],
            ["feedback", "submitted"],
            ["approval", "read"],
            ["board", "render"],
            ["board", "publish"],
            ["board", "list"],
            ["system", "check"],
            ["system", "write"],
            ["finalized", "write"],
            ["finalized", "read"],
            ["finalized", "dependencies"],
            ["finalized", "list"],
            ["audit", "create"],
            ["audit", "add-screenshot"],
            ["audit", "finalize"],
            ["audit", "read"],
            ["audit", "list"],
            ["taste", "show"],
            ["daemon", "status"],
            ["daemon", "stop"],
        ]) {
            expect(parseDesignArgv(args)).toMatchObject({ok: true});
        }
        for (const args of [
            ["run", "unknown"],
            ["image", "unknown"],
            ["feedback", "unknown"],
            ["approval", "unknown"],
            ["board", "unknown"],
            ["system", "unknown"],
            ["finalized", "unknown"],
            ["audit", "unknown"],
            ["taste", "unknown"],
            ["daemon", "unknown"],
        ]) {
            expect(parseDesignArgv(args)).toMatchObject({ok: false});
        }
    });

    test("treats repeated daemon stop without state as already stopped", () => {
        const fx = fixture();
        for (let attempt = 0; attempt < 2; attempt++) {
            const stopped = run(fx, ["daemon", "stop"], {});
            expect(stopped.status, stopped.stderr).toBe(0);
            expect(JSON.parse(stopped.stdout)).toEqual({stopped: false, running: false});
        }
    });

    test("always resolves the design system target from the project root", () => {
        const fx = fixture();
        const result = json(run(fx, ["system", "check"], {}));

        expect(result["target"]).toBe(join(fx.root, "DESIGN.md"));
    });

    test("creates a plan-bound run, imports verified images, renders a board, and approves one variant", () => {
        const fx = fixture();
        const created = json(run(fx, ["run", "create"], {
            DESIGN_SCREEN: "Checkout",
            DESIGN_BRANCH: "feature/checkout",
            DESIGN_PLAN: "tester-feature-checkout-plan-20260829-100000.md",
            DESIGN_RUN_ID: "checkout-images",
        }));
        const runDir = String(created["runDir"]);
        expect(runDir).toContain(join("projects", "owner-repo", "designs"));
        expect(readDesignSession(runDir)).toMatchObject({
            runId: "checkout-images",
            plan: "tester-feature-checkout-plan-20260829-100000.md",
            branch: "feature/checkout",
            status: "created",
        });

        for (const label of ["A", "B", "C"]) {
            const imported = json(run(fx, ["image", "import"], {
                DESIGN_RUN_DIR: runDir,
                DESIGN_LABEL: label,
                DESIGN_IMAGE_PATH: fx.image,
                DESIGN_INSPECTION_STATUS: label === "C" ? "unchecked" : "pass",
                DESIGN_INSPECTION_ISSUES: label === "C" ? "Host inspection unavailable" : "",
            }));
            expect(imported["label"]).toBe(label);
            expect(existsSync(String(imported["path"]))).toBe(true);
        }

        const rendered = json(run(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Checkout directions",
        }));
        expect(rendered).toMatchObject({
            runId: "checkout-images",
            revision: 1,
            labels: ["A", "B", "C"],
        });
        expect(String(rendered["capabilityToken"]).length).toBeGreaterThanOrEqual(16);
        const html = String(rendered["html"]);
        expect(readFileSync(html, "utf8")).toContain("Checkout directions");
        expect(readDesignSession(runDir)).toMatchObject({status: "board_ready", revision: 1});
        expect(json(run(fx, ["feedback", "pending"], {DESIGN_RUN_DIR: runDir})))
            .toEqual({feedback: null});
        expect(json(run(fx, ["approval", "read"], {DESIGN_RUN_DIR: runDir})))
            .toEqual({approval: null});
        const session = readDesignSession(runDir);
        writeDesignFeedback(runDir, {
            version: 1,
            runId: "checkout-images",
            revision: 1,
            action: "submit",
            preferred: "B",
            ratings: {B: 5},
            comments: {B: "Keep the hierarchy"},
            overall: "Use B",
            boardId: "b-00000000-0000-4000-8000-000000000004",
            publishedAt: new Date(Date.parse(session.createdAt) + 1).toISOString(),
        });
        expect(json(run(fx, ["feedback", "submitted"], {DESIGN_RUN_DIR: runDir})))
            .toMatchObject({feedback: {runId: "checkout-images", preferred: "B"}});

        const approved = json(run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "B",
            DESIGN_DIRECTION: "Use the compact B direction with inline errors.",
        }));
        expect(approved).toMatchObject({
            runId: "checkout-images",
            revision: 1,
            screen: "Checkout",
            branch: "feature/checkout",
            plan: "tester-feature-checkout-plan-20260829-100000.md",
        });
        expect(String(approved["imagePath"])).toContain("variant-B.png");
        expect(json(run(fx, ["approval", "read"], {DESIGN_RUN_DIR: runDir})))
            .toEqual({approval: approved});
        expect(JSON.parse(readFileSync(join(runDir, "approved.json"), "utf8")))
            .toEqual(approved);
        expect(readDesignSession(runDir).status).toBe("approved");
        expect(existsSync(join(fx.stateRoot, "projects", "owner-repo", "taste-profile.json"))).toBe(false);
    });

    test("rejects invalid plan binding, inspection status, empty boards, and unknown approvals", () => {
        const fx = fixture();
        const invalidPlan = run(fx, ["run", "create"], {
            DESIGN_SCREEN: "Checkout",
            DESIGN_BRANCH: "main",
            DESIGN_PLAN: "plans/checkout.md",
        });
        expect(invalidPlan.status).not.toBe(0);
        expect(invalidPlan.stderr).toContain("basename");

        const created = json(run(fx, ["run", "create"], {
            DESIGN_SCREEN: "Checkout",
            DESIGN_BRANCH: "main",
            DESIGN_PLAN: "tester-main-plan-20260829-100000.md",
            DESIGN_RUN_ID: "guarded-run",
        }));
        const runDir = String(created["runDir"]);
        const invalidInspection = run(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: fx.image,
            DESIGN_INSPECTION_STATUS: "available",
        });
        expect(invalidInspection.status).not.toBe(0);
        expect(invalidInspection.stderr).toContain("pass, fail, or unchecked");

        const emptyBoard = run(fx, ["board", "render"], {DESIGN_RUN_DIR: runDir});
        expect(emptyBoard.status).not.toBe(0);
        expect(emptyBoard.stderr).toContain("at least one variant");

        expect(json(run(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: fx.image,
            DESIGN_INSPECTION_STATUS: "pass",
        }))["label"]).toBe("A");
        const unknownApproval = run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "B",
            DESIGN_DIRECTION: "Unknown direction",
        });
        expect(unknownApproval.status).not.toBe(0);
        expect(unknownApproval.stderr).toContain("not part of this design run");
    });

    test("records consultation and shotgun taste only after approval", () => {
        const fx = fixture();
        expect(json(run(fx, ["taste", "show"], {}))).toMatchObject({
            version: 1,
            updatedAt: null,
            history: [],
        });
        const consultation = createTasteRun(fx, "consultation-taste", "consultation");
        json(run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: consultation,
            DESIGN_APPROVED_LABEL: "A",
            DESIGN_DIRECTION: "Use the approved consultation direction",
            DESIGN_TASTE_EVIDENCE: tasteEvidence("Geist"),
        }));
        const shotgun = createTasteRun(fx, "shotgun-taste", "shotgun");
        json(run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: shotgun,
            DESIGN_APPROVED_LABEL: "A",
            DESIGN_DIRECTION: "Use the approved shotgun direction",
            DESIGN_TASTE_EVIDENCE: tasteEvidence("GEIST"),
        }));

        const shown = json(run(fx, ["taste", "show"], {}));
        const history = shown["history"] as Array<Record<string, unknown>>;
        expect(history.map((item) => [item["sourceRunId"], item["sourceKind"]])).toEqual([
            ["consultation-taste", "consultation"],
            ["shotgun-taste", "shotgun"],
        ]);
        const dimensions = shown["dimensions"] as Record<string, Record<string, Array<Record<string, unknown>>>>;
        expect(dimensions["fonts"]?.["approved"]?.[0]).toMatchObject({
            value: "Geist",
            evidenceCount: 2,
            baseConfidence: 2 / 3,
        });
    });

    test("rejects missing or malformed taste evidence before approval", () => {
        const fx = fixture();
        const runDir = createTasteRun(fx, "missing-taste", "consultation");
        const approval = join(runDir, "approved.json");
        const missing = run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "A",
            DESIGN_DIRECTION: "Missing evidence",
        });
        expect(missing.status).not.toBe(0);
        expect(missing.stderr).toContain("DESIGN_TASTE_EVIDENCE is required");
        expect(existsSync(approval)).toBe(false);

        const malformed = run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "A",
            DESIGN_DIRECTION: "Malformed evidence",
            DESIGN_TASTE_EVIDENCE: "{broken",
        });
        expect(malformed.status).not.toBe(0);
        expect(malformed.stderr).toContain("must be valid JSON");
        expect(existsSync(approval)).toBe(false);
        expect(existsSync(join(fx.stateRoot, "projects", "owner-repo", "taste-profile.json"))).toBe(false);
    });
});
