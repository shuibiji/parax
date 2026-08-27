/**
 * @fileoverview 验证第二版设计会话和批准记录的兼容行为
 */
// Tier: gate · Cost: free · Method: isolated versioned session and approval round trips.
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createDesignRun,
    importGeneratedImage,
    isVerifiableDesignApproval,
    listDesignApprovals,
    listDesignRuns,
    readDesignApproval,
    readDesignSession,
    writeDesignApproval,
} from "../lib/design-artifact.ts";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];
/**
 * 创建第二版设计会话临时夹具
 * @returns 临时根目录和状态根目录
 */
function fixture(): {root: string; stateRoot: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-session-v2-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state")};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design session v2", () => {
    test("records an exact standalone input and carries it into approval", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "feature/design",
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            runId: "shotgun-dashboard",
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        expect(created.session).toMatchObject({
            version: 2,
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            plan: null,
        });

        const image = join(fx.root, "approved.png");
        writeFileSync(image, TINY_PNG);
        const variant = importGeneratedImage({
            runDir: created.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        writeDesignApproval(created.runDir, {
            runId: created.session.runId,
            revision: 1,
            screen: created.session.screen,
            imagePath: variant.path,
            direction: "Use the compact direction",
            branch: created.session.branch,
            approvedAt: "2026-08-24T10:05:00.000Z",
        });
        expect(readDesignApproval(created.runDir)).toMatchObject({
            version: 3,
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            runId: "shotgun-dashboard",
        });
    });

    test("normalizes a version-one plan run without rewriting it", () => {
        const fx = fixture();
        const runDir = join(fx.stateRoot, "projects", "owner-repo", "designs", "legacy-run");
        mkdirSync(runDir, {recursive: true});
        const legacy = {
            version: 1,
            runId: "legacy-run",
            slug: "owner-repo",
            screen: "Checkout",
            branch: "main",
            plan: "tester-main-plan.md",
            status: "approved",
            revision: 2,
            variants: [],
            createdAt: "2026-08-23T10:00:00.000Z",
            updatedAt: "2026-08-23T10:10:00.000Z",
        };
        const serialized = `${JSON.stringify(legacy, null, 2)}\n`;
        writeFileSync(join(runDir, "session.json"), serialized);

        expect(readDesignSession(runDir)).toMatchObject({
            version: 2,
            kind: "plan-review",
            input: {type: "plan", value: "tester-main-plan.md"},
        });
        expect(readFileSync(join(runDir, "session.json"), "utf8")).toBe(serialized);

        writeFileSync(join(runDir, "approved.json"), `${JSON.stringify({
            version: 2,
            runId: "legacy-run",
            revision: 2,
            screen: "Checkout",
            imagePath: join(runDir, "legacy-approved.png"),
            direction: "Legacy approval",
            branch: "main",
            plan: "tester-main-plan.md",
            kind: "plan-review",
            input: {type: "plan", value: "tester-main-plan.md"},
            approvedAt: "2026-08-23T10:10:00.000Z",
        })}\n`);
        const legacyApproval = readDesignApproval(runDir);
        expect(legacyApproval.version).toBe(2);
        expect(isVerifiableDesignApproval(legacyApproval)).toBe(false);
    });

    test("lists only validated runs and approvals by recorded creation time", () => {
        const fx = fixture();
        const later = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Later",
            branch: "main",
            kind: "consultation",
            input: {type: "image", value: "references/later.png"},
            runId: "later",
            now: new Date("2026-08-24T12:00:00.000Z"),
        });
        const earlier = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Earlier",
            branch: "main",
            kind: "html",
            input: {type: "approved-run", value: "approved-source"},
            runId: "earlier",
            now: new Date("2026-08-24T09:00:00.000Z"),
        });
        const approvedImage = join(fx.root, "earlier-approved.png");
        writeFileSync(approvedImage, TINY_PNG);
        const approvedVariant = importGeneratedImage({
            runDir: earlier.runDir,
            label: "A",
            savedPath: approvedImage,
            inspection: {status: "pass", issues: ""},
        });
        writeDesignApproval(earlier.runDir, {
            runId: earlier.session.runId,
            revision: 1,
            screen: earlier.session.screen,
            imagePath: approvedVariant.path,
            direction: "Approved early direction",
            branch: "main",
            approvedAt: "2026-08-24T09:10:00.000Z",
        });
        const invalid = join(fx.stateRoot, "projects", "owner-repo", "designs", "invalid");
        mkdirSync(invalid, {recursive: true});
        writeFileSync(join(invalid, "session.json"), "{}\n");

        expect(listDesignRuns(fx.stateRoot, "owner-repo").map((item) => item.session.runId))
            .toEqual(["earlier", "later"]);
        expect(listDesignApprovals(fx.stateRoot, "owner-repo").map((item) => item.approval.runId))
            .toEqual(["earlier"]);
        expect(later.session.runId).toBe("later");
    });

    test("rejects missing, mismatched, and unsafe input descriptors", () => {
        const fx = fixture();
        const base = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            kind: "shotgun" as const,
            runId: "invalid-input",
        };
        expect(() => createDesignRun({...base, input: {type: "description", value: ""}})).toThrow(/input/i);
        expect(() => createDesignRun({...base, input: {type: "plan", value: "../plan.md"}})).toThrow(/plan|input/i);
        expect(() => createDesignRun({...base, kind: "plan-review", input: {type: "description", value: "wrong"}})).toThrow(/plan|input/i);
    });
});
