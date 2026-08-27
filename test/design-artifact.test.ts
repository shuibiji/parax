/**
 * @fileoverview 验证设计运行产物的身份、媒体和生命周期写入
 *
 * Tier: gate. Cost: free. Method: synthetic run artifacts and real media bytes.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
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

// 最小有效 PNG 和临时状态根登记
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);

const roots: string[] = [];

/**
 * 创建并登记临时设计状态根
 * @returns 临时状态根
 */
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
        const repeated = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Account Settings",
            branch: "feature/design",
            plan: "tester-main-plan-20260822-000000.md",
            runId: "run-a",
            now: new Date("2026-08-22T13:34:56.000Z"),
        });
        expect(repeated).toEqual(first);
        expect(() => createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Different Screen",
            branch: "feature/design",
            plan: "tester-main-plan-20260822-000000.md",
            runId: "run-a",
        })).toThrow(/identity conflict/i);
    });

    test("resumes an empty interrupted run directory by explicit identity", () => {
        const root = stateRoot();
        const runDir = join(root, "projects/owner-repo/designs/dashboard-20260822-123456-run-resume");
        mkdirSync(runDir, {recursive: true});
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "run-resume",
            now: new Date("2026-08-22T13:00:00.000Z"),
        });
        expect(created.runDir).toBe(runDir);
        expect(readDesignSession(runDir)).toEqual(created.session);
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

    test("reuses a completed design lifecycle and rejects identity conflicts", () => {
        const root = stateRoot();
        const {runDir} = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "run-repeat",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const image = join(root, "approved.png");
        writeFileSync(image, TINY_PNG);
        const inspection = {status: "pass" as const, issues: ""};
        const variant = importGeneratedImage({runDir, label: "A", savedPath: image, inspection});
        transitionDesignRun(runDir, "board_ready", {revision: 1});
        const pending = {
            runId: "run-repeat",
            revision: 1,
            action: "regenerate" as const,
            preferred: "A",
            ratings: {A: 4},
            comments: {A: "Keep the hierarchy"},
            overall: "Try a denser version",
        };
        const feedback = {
            runId: "run-repeat",
            revision: 2,
            action: "submit" as const,
            preferred: "A",
            ratings: {A: 5},
            comments: {},
            overall: "Use A",
        };
        const approval = {
            runId: "run-repeat",
            revision: 2,
            screen: "Dashboard",
            imagePath: variant.path,
            direction: "Use A",
            branch: "main",
            plan: null,
            approvedAt: "2026-08-22T13:00:00.000Z",
        };
        writeDesignFeedbackPending(runDir, pending);
        writeDesignFeedback(runDir, feedback);
        writeDesignApproval(runDir, approval);

        const paths = ["session.json", "variant-A.png", "feedback-pending.json", "feedback.json", "approved.json"]
            .map((name) => join(runDir, name));
        const before = new Map(paths.map((path) => [path, readFileSync(path)]));
        expect(importGeneratedImage({runDir, label: "A", savedPath: image, inspection})).toEqual(variant);
        expect(transitionDesignRun(runDir, "board_ready", {revision: 2})).toMatchObject({
            status: "approved",
            revision: 2,
        });
        writeDesignFeedbackPending(runDir, pending);
        writeDesignFeedback(runDir, feedback);
        writeDesignApproval(runDir, {...approval, approvedAt: "2026-08-22T14:00:00.000Z"});
        for (const path of paths) {
            expect(readFileSync(path)).toEqual(before.get(path)!);
        }

        expect(() => writeDesignFeedback(runDir, {...feedback, overall: "Changed"})).toThrow(/conflict/i);
        expect(() => writeDesignApproval(runDir, {...approval, direction: "Changed"})).toThrow(/conflict/i);
        expect(() => importGeneratedImage({
            runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "fail", issues: "Changed"},
        })).toThrow(/conflict|approved/i);
    });
});
