// Tier: gate · Cost: free · Method: real design CLI subprocess lifecycle.
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {parseDesignArgv} from "../bin/parax-design.ts";
import {readDesignSession} from "../lib/design-artifact.ts";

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

function run(fx: Fixture, args: string[], env: Record<string, string>): CommandResult {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...fx.env, ...env},
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

function json(result: CommandResult): Record<string, unknown> {
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true});
});

describe("design artifact CLI", () => {
    test("parses the run, image, board, and daemon command families", () => {
        expect(parseDesignArgv(["run", "create"])).toMatchObject({ok: true});
        expect(parseDesignArgv(["run", "approve"])).toMatchObject({ok: true});
        expect(parseDesignArgv(["image", "import"])).toMatchObject({ok: true});
        expect(parseDesignArgv(["board", "render"])).toMatchObject({ok: true});
        expect(parseDesignArgv(["board", "publish"])).toMatchObject({ok: true});
        expect(parseDesignArgv(["daemon", "status"])).toMatchObject({ok: true});
        expect(parseDesignArgv(["run", "unknown"])).toMatchObject({ok: false});
        expect(parseDesignArgv(["image", "unknown"])).toMatchObject({ok: false});
    });

    test("creates a plan-bound run, imports verified images, renders a board, and approves one variant", () => {
        const fx = fixture();
        const created = json(run(fx, ["run", "create"], {
            DESIGN_SCREEN: "Checkout",
            DESIGN_BRANCH: "feature/checkout",
            DESIGN_PLAN: "plan-checkout.md",
            DESIGN_RUN_ID: "checkout-images",
        }));
        const runDir = String(created["runDir"]);
        expect(runDir).toContain(join("projects", "owner-repo", "designs"));
        expect(readDesignSession(runDir)).toMatchObject({
            runId: "checkout-images",
            plan: "plan-checkout.md",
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

        const approved = json(run(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "B",
            DESIGN_DIRECTION: "Use the compact B direction with inline errors.",
            DESIGN_APPROVED_AT: "2026-08-22T00:00:00.000Z",
        }));
        expect(approved).toMatchObject({
            runId: "checkout-images",
            revision: 1,
            screen: "Checkout",
            branch: "feature/checkout",
            plan: "plan-checkout.md",
        });
        expect(String(approved["imagePath"])).toContain("variant-B.png");
        expect(JSON.parse(readFileSync(join(runDir, "approved.json"), "utf8")))
            .toEqual(approved);
        expect(readDesignSession(runDir).status).toBe("approved");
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
            DESIGN_PLAN: "checkout.md",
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
});
