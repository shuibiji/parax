// Tier: gate · Cost: free · Method: synthetic run artifacts and real media bytes.
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {
    createDesignRun,
    importGeneratedImage,
    readDesignApproval,
    readDesignSession,
    transitionDesignRun,
    writeDesignApproval,
    writeDesignFeedback,
    writeDesignFeedbackPending,
} from "../lib/design-artifact.ts";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);

const roots: string[] = [];

function stateRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-design-artifact-"));
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design run artifacts", () => {
    test("same-screen runs remain distinct and start with a durable session", () => {
        const root = stateRoot();
        const first = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Account Settings",
            branch: "feature/design",
            plan: "tester-main-plan-20260822-000000.md",
            runId: "run-a",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const second = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Account Settings",
            branch: "feature/design",
            runId: "run-b",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });

        expect(first.runDir).not.toBe(second.runDir);
        expect(basename(first.runDir)).toBe("account-settings-20260822-123456-run-a");
        expect(basename(second.runDir)).toBe("account-settings-20260822-123456-run-b");
        expect(existsSync(join(first.runDir, "session.json"))).toBe(true);
        expect(readDesignSession(first.runDir)).toEqual({
            version: 2,
            runId: "run-a",
            slug: "owner-repo",
            screen: "Account Settings",
            branch: "feature/design",
            plan: "tester-main-plan-20260822-000000.md",
            kind: "plan-review",
            input: {type: "plan", value: "tester-main-plan-20260822-000000.md"},
            status: "created",
            revision: 0,
            variants: [],
            createdAt: "2026-08-22T12:34:56.000Z",
            updatedAt: "2026-08-22T12:34:56.000Z",
        });
        expect(readDesignSession(second.runDir)).toEqual({
            version: 2,
            runId: "run-b",
            slug: "owner-repo",
            screen: "Account Settings",
            branch: "feature/design",
            plan: null,
            kind: "consultation",
            input: {type: "description", value: "Account Settings"},
            status: "created",
            revision: 0,
            variants: [],
            createdAt: "2026-08-22T12:34:56.000Z",
            updatedAt: "2026-08-22T12:34:56.000Z",
        });
        expect(() => createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Account Settings",
            branch: "feature/design",
            plan: "tester-main-plan-20260822-000000.md",
            runId: "run-a",
            now: new Date("2026-08-22T12:34:56.000Z"),
        })).toThrow(/already exists|EEXIST/i);
    });

    test("imports only the exact saved path and preserves the verified media extension", () => {
        const root = stateRoot();
        const {runDir} = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Checkout",
            branch: "main",
            runId: "run-exact",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const exact = join(root, "codex-saved-image");
        const decoy = join(root, "newer-decoy.png");
        writeFileSync(exact, TINY_PNG);
        writeFileSync(decoy, TINY_PNG);

        const imported = importGeneratedImage({
            runDir,
            label: "A",
            savedPath: exact,
            inspection: {status: "unchecked", issues: "host image inspection unavailable"},
        });

        expect(imported.path).toBe(join(runDir, "variant-A.png"));
        expect(imported.mimeType).toBe("image/png");
        expect(readFileSync(imported.path)).toEqual(TINY_PNG);
        expect(readDesignSession(runDir).variants).toEqual([imported]);
        expect(readdirSync(runDir)).not.toContain(basename(decoy));
    });

    test("rejects extension claims that do not match the media bytes", () => {
        const root = stateRoot();
        const {runDir} = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Checkout",
            branch: "main",
            runId: "run-invalid",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const fakePng = join(root, "fake.png");
        writeFileSync(fakePng, "not an image");

        expect(() => importGeneratedImage({
            runDir,
            label: "A",
            savedPath: fakePng,
            inspection: {status: "pass", issues: ""},
        })).toThrow(/unsupported|media|image/i);
        expect(existsSync(join(runDir, "variant-A.png"))).toBe(false);
        expect(readDesignSession(runDir).variants).toEqual([]);
    });

    test("persists lifecycle, pending feedback, final feedback, and approval atomically", () => {
        const root = stateRoot();
        const {runDir} = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "run-state",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });

        const approvedSource = join(root, "approved-B.png");
        writeFileSync(approvedSource, TINY_PNG);
        importGeneratedImage({
            runDir,
            label: "B",
            savedPath: approvedSource,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(runDir, "generating");
        transitionDesignRun(runDir, "board_ready", {revision: 1});
        writeDesignFeedbackPending(runDir, {
            runId: "run-state",
            revision: 1,
            action: "regenerate",
            preferred: "A",
            ratings: {A: 4},
            comments: {A: "Keep the hierarchy"},
            overall: "Try a denser version",
        });
        writeDesignFeedback(runDir, {
            runId: "run-state",
            revision: 2,
            action: "submit",
            preferred: "B",
            ratings: {B: 5},
            comments: {},
            overall: "Use B",
        });
        writeDesignApproval(runDir, {
            runId: "run-state",
            revision: 2,
            screen: "Dashboard",
            imagePath: join(runDir, "variant-B.png"),
            direction: "Use B",
            branch: "main",
            plan: "tester-main-plan-20260822-000000.md",
            approvedAt: "2026-08-22T13:00:00.000Z",
        });

        expect(readDesignSession(runDir)).toMatchObject({status: "approved", revision: 2});
        const storedApproval = readDesignApproval(runDir);
        expect(storedApproval).toMatchObject({
            version: 3,
            plan: "tester-main-plan-20260822-000000.md",
            imageSha256: "b259677d40e7345d4076ebdc413f4775472e9098f4fba0024aff5451d595c4e3",
            viewport: {width: 1, height: 1},
        });
        expect(JSON.parse(readFileSync(join(runDir, "approved.json"), "utf8"))).toEqual(storedApproval);
        for (const name of ["session.json", "feedback-pending.json", "feedback.json", "approved.json"]) {
            expect(() => JSON.parse(readFileSync(join(runDir, name), "utf8"))).not.toThrow();
        }
        expect(readdirSync(runDir).sort()).toEqual([
            "approved.json",
            "feedback-pending.json",
            "feedback.json",
            "session.json",
            "variant-B.png",
        ]);
        expect(readdirSync(runDir).some((name) => name.includes(".tmp"))).toBe(false);
    });
});
