/**
 * @fileoverview 验证设计运行产物的身份、媒体和生命周期写入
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
import {pathToFileURL} from "node:url";

import {
    createDesignRun,
    importGeneratedImage,
    listDesignApprovals,
    listDesignRuns,
    readDesignApproval,
    readDesignFeedback,
    readDesignFeedbackPending,
    readDesignSession,
    readOptionalDesignApproval,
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

    test("resumes an exact interrupted run directory with only session temporary bytes", () => {
        const root = stateRoot();
        const runDir = join(root, "projects/owner-repo/designs/dashboard-20260822-123456-run-resume");
        mkdirSync(runDir, {recursive: true});
        const temporary = join(
            runDir,
            "session.json.123.11111111-1111-4111-8111-111111111111.tmp",
        );
        writeFileSync(temporary, "partial\n");
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "run-resume",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        expect(created.runDir).toBe(runDir);
        expect(existsSync(temporary)).toBe(false);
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
            plan: "tester-main-plan-20260822-000000.md",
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
            version: 1,
            runId: "run-state",
            revision: 1,
            action: "regenerate",
            preferred: "B",
            ratings: {B: 4},
            comments: {B: "Keep the hierarchy"},
            overall: "Try a denser version",
            boardId: "b-00000000-0000-4000-8000-000000000001",
            publishedAt: "2026-08-22T12:50:00.000Z",
        });
        writeDesignFeedback(runDir, {
            version: 1,
            runId: "run-state",
            revision: 2,
            action: "submit",
            preferred: "B",
            ratings: {B: 5},
            comments: {},
            overall: "Use B",
            boardId: "b-00000000-0000-4000-8000-000000000001",
            publishedAt: "2026-08-22T12:55:00.000Z",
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
        expect(Object.keys(JSON.parse(
            readFileSync(join(runDir, "session.json"), "utf8"),
        ))).toEqual([
            "version", "runId", "slug", "screen", "branch", "plan", "kind", "input",
            "status", "revision", "variants", "createdAt", "updatedAt",
        ]);
        expect(Object.keys(JSON.parse(
            readFileSync(join(runDir, "feedback-pending.json"), "utf8"),
        ))).toEqual([
            "version", "runId", "revision", "action", "preferred", "ratings", "comments",
            "overall", "boardId", "publishedAt",
        ]);
        expect(Object.keys(JSON.parse(
            readFileSync(join(runDir, "approved.json"), "utf8"),
        ))).toEqual([
            "version", "runId", "revision", "screen", "imagePath", "direction", "branch",
            "plan", "approvedAt", "kind", "input", "imageSha256", "viewport",
        ]);
        for (const name of ["session.json", "feedback-pending.json", "feedback.json", "approved.json"]) {
            const content = readFileSync(join(runDir, name), "utf8");
            expect(() => JSON.parse(content)).not.toThrow();
            expect(content.endsWith("\n")).toBe(true);
            expect(content.endsWith("\n\n")).toBe(false);
            expect(content).not.toContain("\r");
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

    test("rejects open and contradictory feedback records before publication", () => {
        const root = stateRoot();
        const invalid = [
            {unexpected: true},
            {version: 2},
            {action: "submit"},
            {boardId: "board-one"},
            {publishedAt: "not-a-date"},
            {ratings: {B: 5}},
            {remix: {direction: "Unexpected"}},
        ];
        for (const [index, patch] of invalid.entries()) {
            const created = createDesignRun({
                stateRoot: root,
                slug: "owner-repo",
                screen: `Feedback ${index}`,
                branch: "main",
                runId: `strict-feedback-${index}`,
                now: new Date(`2026-08-22T12:34:${String(index).padStart(2, "0")}.000Z`),
            });
            const source = join(root, `feedback-${index}.png`);
            writeFileSync(source, TINY_PNG);
            importGeneratedImage({
                runDir: created.runDir,
                label: "A",
                savedPath: source,
                inspection: {status: "pass", issues: ""},
            });
            transitionDesignRun(created.runDir, "board_ready", {revision: 1});
            const feedback = {
                version: 1,
                runId: created.session.runId,
                revision: 1,
                action: "regenerate" as const,
                preferred: "A",
                ratings: {A: 4},
                comments: {A: "Keep the hierarchy"},
                overall: "Try a denser version",
                boardId: "b-00000000-0000-4000-8000-000000000001",
                publishedAt: "2026-08-22T12:35:00.000Z",
                ...patch,
            };
            expect(
                () => writeDesignFeedbackPending(created.runDir, feedback as never),
                JSON.stringify(feedback),
            ).toThrow(/feedback/i);
            expect(existsSync(join(created.runDir, "feedback-pending.json"))).toBe(false);
        }
    });

    test("rejects feedback publication outside an exact design run", () => {
        const root = stateRoot();
        const orphan = join(root, "orphan");
        mkdirSync(orphan, {recursive: true});
        expect(() => writeDesignFeedback(orphan, {
            version: 1,
            runId: "orphan-run",
            revision: 1,
            action: "submit",
            preferred: null,
            ratings: {},
            comments: {},
            overall: null,
            boardId: "b-00000000-0000-4000-8000-000000000001",
            publishedAt: "2026-08-22T12:35:00.000Z",
        } as never)).toThrow(/session|feedback/i);
        expect(existsSync(join(orphan, "feedback.json"))).toBe(false);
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
            version: 1 as const,
            runId: "run-repeat",
            revision: 1,
            action: "regenerate" as const,
            preferred: "A",
            ratings: {A: 4},
            comments: {A: "Keep the hierarchy"},
            overall: "Try a denser version",
            boardId: "b-00000000-0000-4000-8000-000000000002",
            publishedAt: "2026-08-22T12:50:00.000Z",
        };
        const feedback = {
            version: 1 as const,
            runId: "run-repeat",
            revision: 2,
            action: "submit" as const,
            preferred: "A",
            ratings: {A: 5},
            comments: {},
            overall: "Use A",
            boardId: "b-00000000-0000-4000-8000-000000000002",
            publishedAt: "2026-08-22T12:55:00.000Z",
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

    test("rejects non-canonical session bytes in direct and family reads", () => {
        const root = stateRoot();
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "canonical-session",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const path = join(created.runDir, "session.json");
        const canonical = readFileSync(path, "utf8");
        const value = JSON.parse(canonical) as Record<string, unknown>;
        const reordered = JSON.stringify({runId: value.runId, ...value}, null, 2) + "\n";
        const mutations = [
            canonical.slice(0, -1),
            `${canonical}\n`,
            canonical.replaceAll("\n", "\r\n"),
            reordered,
        ];

        for (const mutation of mutations) {
            expect(mutation).not.toBe(canonical);
            writeFileSync(path, mutation);
            expect(() => readDesignSession(created.runDir)).toThrow(/canonical|bytes|session/i);
            expect(() => listDesignRuns(root, "owner-repo")).toThrow(/canonical|bytes|session/i);
            expect(() => transitionDesignRun(created.runDir, "generating"))
                .toThrow(/canonical|bytes|session/i);
            expect(readFileSync(path, "utf8")).toBe(mutation);
            writeFileSync(path, canonical);
        }
    });

    test("strictly parses every formal run candidate and every present approval", () => {
        const root = stateRoot();
        const approved = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Approved",
            branch: "main",
            runId: "approved-run",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const image = join(root, "approved.png");
        expect(readOptionalDesignApproval(approved.runDir)).toBeNull();
        writeFileSync(image, TINY_PNG);
        const variant = importGeneratedImage({
            runDir: approved.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(approved.runDir, "board_ready", {revision: 1});
        writeDesignApproval(approved.runDir, {
            runId: "approved-run",
            revision: 1,
            screen: "Approved",
            imagePath: variant.path,
            direction: "Use A",
            branch: "main",
            plan: null,
            approvedAt: "2026-08-22T13:00:00.000Z",
        });
        createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Optional",
            branch: "main",
            runId: "without-approval",
            now: new Date("2026-08-22T12:35:56.000Z"),
        });
        expect(listDesignApprovals(root, "owner-repo")).toHaveLength(1);

        const approvalPath = join(approved.runDir, "approved.json");
        const canonicalApproval = readFileSync(approvalPath, "utf8");
        writeFileSync(approvalPath, canonicalApproval.slice(0, -1));
        expect(() => readOptionalDesignApproval(approved.runDir))
            .toThrow(/approval|canonical|bytes/i);
        expect(() => listDesignApprovals(root, "owner-repo"))
            .toThrow(/approval|canonical|bytes/i);
        writeFileSync(approvalPath, canonicalApproval);

        const malformed = join(
            root,
            "projects/owner-repo/designs/broken-20260822-123656-formal-run",
        );
        mkdirSync(malformed, {recursive: true});
        writeFileSync(join(malformed, "session.json"), "{}\n");
        expect(() => listDesignRuns(root, "owner-repo")).toThrow(/session/i);
        expect(() => createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Next",
            branch: "main",
            runId: "next-run",
            now: new Date("2026-08-22T12:37:56.000Z"),
        })).toThrow(/session/i);
    });

    test("rejects malformed existing feedback instead of treating it as absent", () => {
        const root = stateRoot();
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Feedback",
            branch: "main",
            runId: "strict-feedback-bytes",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const image = join(root, "feedback.png");
        writeFileSync(image, TINY_PNG);
        importGeneratedImage({
            runDir: created.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(created.runDir, "board_ready", {revision: 1});
        const feedback = {
            version: 1 as const,
            runId: "strict-feedback-bytes",
            revision: 1,
            action: "regenerate" as const,
            preferred: "A",
            ratings: {A: 4},
            comments: {},
            overall: null,
            boardId: "b-00000000-0000-4000-8000-000000000003",
            publishedAt: "2026-08-22T12:50:00.000Z",
        };
        expect(readDesignFeedbackPending(created.runDir)).toBeNull();
        expect(readDesignFeedback(created.runDir)).toBeNull();
        writeDesignFeedbackPending(created.runDir, feedback);
        const path = join(created.runDir, "feedback-pending.json");
        const malformed = readFileSync(path, "utf8").replaceAll("\n", "\r\n");
        writeFileSync(path, malformed);
        expect(() => readDesignFeedbackPending(created.runDir))
            .toThrow(/feedback|canonical|bytes/i);
        expect(() => writeDesignFeedbackPending(created.runDir, feedback))
            .toThrow(/feedback|canonical|bytes/i);
        expect(readFileSync(path, "utf8")).toBe(malformed);
    });

    test("rejects non-canonical project and run identities before allocation", () => {
        const root = stateRoot();
        const base = {
            stateRoot: root,
            screen: "Dashboard",
            branch: "main",
        };
        expect(() => createDesignRun({...base, slug: "Owner Repo", runId: "valid-run"}))
            .toThrow(/slug|canonical/i);
        expect(() => createDesignRun({...base, slug: "owner-repo", runId: "Run_A"}))
            .toThrow(/run ID|canonical/i);
        expect(() => listDesignRuns(root, "Owner Repo")).toThrow(/slug|canonical/i);
        expect(existsSync(join(root, "projects", "unknown"))).toBe(false);
    });

    test("rejects backwards and post-completion revision transitions", () => {
        const root = stateRoot();
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Transitions",
            branch: "main",
            runId: "strict-transitions",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        transitionDesignRun(created.runDir, "board_ready", {revision: 2});
        const before = readFileSync(join(created.runDir, "session.json"), "utf8");
        expect(() => transitionDesignRun(created.runDir, "generating", {revision: 1}))
            .toThrow(/backwards|revision/i);
        expect(() => transitionDesignRun(created.runDir, "unknown" as never))
            .toThrow(/status/i);
        expect(readFileSync(join(created.runDir, "session.json"), "utf8")).toBe(before);

        const image = join(root, "transition.png");
        writeFileSync(image, TINY_PNG);
        const variant = importGeneratedImage({
            runDir: created.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(created.runDir, "board_ready", {revision: 2});
        writeDesignApproval(created.runDir, {
            runId: "strict-transitions",
            revision: 2,
            screen: "Transitions",
            imagePath: variant.path,
            direction: "Use A",
            branch: "main",
            plan: null,
            approvedAt: "2026-08-22T13:00:00.000Z",
        });
        expect(() => transitionDesignRun(created.runDir, "generating", {revision: 3}))
            .toThrow(/completed|revision/i);
        expect(readDesignSession(created.runDir)).toMatchObject({status: "approved", revision: 2});
    });

    test("serializes concurrent variant imports without losing session entries", async () => {
        const root = stateRoot();
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Concurrent",
            branch: "main",
            runId: "concurrent-imports",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const source = join(root, "large.png");
        const bytes = Buffer.alloc(4 * 1024 * 1024);
        TINY_PNG.copy(bytes);
        writeFileSync(source, bytes);
        const gate = join(root, "go");
        const worker = join(root, "import-worker.ts");
        const moduleUrl = pathToFileURL(join(import.meta.dir, "../lib/design-artifact.ts")).href;
        writeFileSync(worker, [
            `import {existsSync, writeFileSync} from "node:fs";`,
            `import {importGeneratedImage} from ${JSON.stringify(moduleUrl)};`,
            `const [runDir, source, label, ready, gate] = process.argv.slice(2);`,
            `writeFileSync(ready!, "ready\\n");`,
            `while (!existsSync(gate!)) { Bun.sleepSync(5); }`,
            `importGeneratedImage({runDir: runDir!, label: label!, savedPath: source!, inspection: {status: "pass", issues: ""}});`,
        ].join("\n"));
        const labels = ["A", "B", "C", "D", "E", "F"];
        const children = labels.map((label) => Bun.spawn([
            process.execPath,
            worker,
            created.runDir,
            source,
            label,
            join(root, `ready-${label}`),
            gate,
        ], {stdout: "pipe", stderr: "pipe"}));
        while (labels.some((label) => !existsSync(join(root, `ready-${label}`)))) {
            await Bun.sleep(5);
        }
        writeFileSync(gate, "go\n");
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));
        expect(results.map((result) => result.exitCode), JSON.stringify(results))
            .toEqual(labels.map(() => 0));
        expect(readDesignSession(created.runDir).variants.map((variant) => variant.label))
            .toEqual(labels);
    }, 20_000);
});
