// Tier: gate · Cost: free · Method: extract and execute production Bash in an isolated repository.
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import {checkPlanArtifactShape, extractDesignEvidence} from "../lib/plan-artifact.ts";
import {genPlanDesignReview} from "../scripts/resolvers/gen-plan-design-review.ts";
import type {BuildContext} from "../scripts/resolvers/index.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan-design-review", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan-design-review", "SKILL.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const REVIEW_LOG_CLI = join(ROOT, "bin", "parax-review-log.ts");
const DESIGN_CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const RESOLVER_CONTEXT: BuildContext = {
    skillName: "plan-design-review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    hostName: "claude",
};
const dirs: string[] = [];

const BASE_PLAN = [
    "# Plan: Checkout refresh",
    "",
    "## Problem Statement",
    "Checkout needs complete interaction states.",
    "",
    "## Implementation Tasks",
    "- Build checkout.",
    "",
].join("\n");

const MOCKUPS = [
    "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
    "|----------------|-------------|--------|-----------|-------|",
    "| Checkout | ~/.parax/projects/owner-repo/designs/checkout-run/variant-A.png | image-run-a | Compact | Keep errors inline |",
    "",
].join("\n");

interface Fixture {
    root: string;
    home: string;
    planA: string;
    planB: string;
    mockups: string;
    image: string;
    env: Record<string, string>;
}

interface PublicationBlocks {
    setup: string;
    render: string;
    publish: string;
}

interface CommandResult {
    status: number | null;
    stdout: string;
    stderr: string;
}

function bashBlocks(text: string): string[] {
    return [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
}

function oneBlock(blocks: string[], marker: string): string {
    const found = blocks.filter((block) => block.includes(marker));
    expect(found, `expected one production Bash block containing ${marker}`).toHaveLength(1);
    return found[0]!;
}

function publicationBlocks(text: string): PublicationBlocks {
    const blocks = bashBlocks(text);
    return {
        setup: oneBlock(blocks, "approved-mockups.XXXXXXXX.md"),
        render: oneBlock(blocks, "parax-plan-artifact.ts mockups-render"),
        publish: oneBlock(blocks, "parax-plan-artifact.ts plan-replace"),
    };
}

function runtimeBlock(text: string, marker: string): string {
    return oneBlock(bashBlocks(text), marker);
}

function fill(block: string, values: Record<string, string>): string {
    let result = block.replaceAll("${PARAX_ROOT}", ROOT);
    for (const [placeholder, value] of Object.entries(values)) {
        result = result.replaceAll(`<${placeholder}>`, value);
    }
    expect(result, "runtime command still contains an unfilled prose placeholder").not.toMatch(/<[^>]+>/);
    return result;
}

function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-prose-"));
    dirs.push(root);
    const home = join(root, "home");
    const planA = join(root, "plan-a.md");
    const planB = join(root, "plan-b.md");
    const mockups = join(root, "approved-mockups.md");
    const image = join(root, "generated.png");
    writeFileSync(planA, BASE_PLAN);
    writeFileSync(planB, BASE_PLAN.replace("Checkout refresh", "Account refresh"));
    writeFileSync(mockups, MOCKUPS);
    writeFileSync(image, TINY_PNG);

    const git = (...args: string[]) => spawnSync("git", args, {
        cwd: root,
        encoding: "utf8",
        timeout: 10_000,
        env: {
            ...process.env,
            HOME: home,
            GIT_AUTHOR_NAME: "design fixture",
            GIT_AUTHOR_EMAIL: "design@fixture.test",
            GIT_COMMITTER_NAME: "design fixture",
            GIT_COMMITTER_EMAIL: "design@fixture.test",
        },
    });
    expect(git("init", "-q", "-b", "main").status).toBe(0);
    expect(git("add", "plan-a.md", "plan-b.md").status).toBe(0);
    expect(git("commit", "-q", "-m", "seed plans").status).toBe(0);

    return {
        root,
        home,
        planA,
        planB,
        mockups,
        image,
        env: {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
            SLUG: "owner-repo",
            MOCKUPS_SOURCE: mockups,
        },
    };
}

function runPublication(
    fx: Fixture,
    plan: string,
    designRunId: string,
    through: "render" | "publish",
): CommandResult {
    const blocks = publicationBlocks(readFileSync(TEMPLATE, "utf8"));
    const script = [
        blocks.setup,
        "cp -- \"$MOCKUPS_SOURCE\" \"$MOCKUPS_TEMP\"",
        blocks.render,
        ...(through === "publish" ? [blocks.publish] : []),
    ].join("\n");
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", script], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 30_000,
        env: {
            ...fx.env,
            PLAN_FILE: plan,
            DESIGN_REVIEW_RUN_ID: designRunId,
        },
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

function runBash(fx: Fixture, script: string): CommandResult {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", script], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 30_000,
        env: fx.env,
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

function commandJson(result: CommandResult): Record<string, unknown> {
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

function outputValue(stdout: string, key: string): string {
    const line = stdout.split("\n").find((entry) => entry.startsWith(`${key}=`));
    expect(line, `missing ${key} in production command output`).toBeDefined();
    return line!.slice(key.length + 1);
}

function reviewLog(
    fx: Fixture,
    command: "read" | "write",
    input = "",
): CommandResult {
    const result = spawnSync("bun", [REVIEW_LOG_CLI, command], {
        cwd: fx.root,
        encoding: "utf8",
        input,
        timeout: 20_000,
        env: fx.env,
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

function reviewRecords(stdout: string): Array<Record<string, unknown>> {
    const json = stdout.split("---HEAD---")[0]?.trim() ?? "";
    const parsed: unknown = json ? JSON.parse(json) : [];
    expect(Array.isArray(parsed)).toBe(true);
    return parsed as Array<Record<string, unknown>>;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        spawnSync("bun", [DESIGN_CLI, "daemon", "stop", "--force"], {
            cwd: dir,
            encoding: "utf8",
            timeout: 10_000,
            env: {
                ...process.env,
                HOME: join(dir, "home"),
                PARAX_STATE_ROOT: join(dir, "home", ".parax"),
                SLUG: "owner-repo",
            },
        });
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan-design-review production publication prose", () => {
    test("template and generated skill carry the same three publication blocks", () => {
        expect(publicationBlocks(readFileSync(GENERATED, "utf8")))
            .toEqual(publicationBlocks(readFileSync(TEMPLATE, "utf8")));
    });

    test("resolver output and generated skill carry the same artifact-runtime command blocks", () => {
        const resolver = genPlanDesignReview(RESOLVER_CONTEXT, "runtime");
        const generated = readFileSync(GENERATED, "utf8");
        for (const marker of [
            "parax-design.ts run create",
            "parax-design.ts image import",
            "parax-design.ts board render",
            "parax-design.ts run approve",
        ]) {
            expect(runtimeBlock(generated, marker)).toBe(runtimeBlock(resolver, marker));
        }
    });

    test("the extracted runtime commands create, import, render, publish, and approve one run", () => {
        const fx = fixture();
        const source = readFileSync(GENERATED, "utf8");
        const created = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts run create"),
            {
                "screen-or-coherent-screen-set": "Checkout",
                "frozen-branch": "main",
                "selected-plan-basename": basename(fx.planA),
                "unique-image-run-id": "image-run-prose",
            },
        )));
        const runDir = String(created["runDir"]);

        for (const label of ["A", "B", "C"]) {
            const imported = commandJson(runBash(fx, fill(
                runtimeBlock(source, "parax-design.ts image import"),
                {
                    "run-dir-from-create": runDir,
                    "A|B|C": label,
                    "exact-imagegen-result-path": fx.image,
                    "pass|fail|unchecked": label === "C" ? "unchecked" : "pass",
                    "concrete-problems-or-empty": label === "C" ? "Inspection unavailable" : "",
                },
            )));
            expect(imported["label"]).toBe(label);
        }

        const board = runtimeBlock(source, "parax-design.ts board render");
        const publishStart = board.indexOf("\nDESIGN_HTML=");
        expect(publishStart).toBeGreaterThan(0);
        const rendered = commandJson(runBash(fx, fill(board.slice(0, publishStart), {
            "run-dir": runDir,
            "comparison-title": "Checkout directions",
        })));
        const published = commandJson(runBash(fx, fill(board.slice(publishStart + 1), {
            "html-from-render": String(rendered["html"]),
            "run-id-from-render": String(rendered["runId"]),
            "revision-from-render": String(rendered["revision"]),
            "comma-separated-labels-from-render": (rendered["labels"] as string[]).join(","),
            "capability-token-from-render": String(rendered["capabilityToken"]),
        })));
        expect(String(published["url"])).toContain("127.0.0.1");
        const listed = commandJson(runBash(
            fx,
            `bun ${JSON.stringify(DESIGN_CLI)} board list`,
        ));
        expect(listed["boards"]).toEqual([
            expect.objectContaining({runId: "image-run-prose", revision: 1, state: "serving"}),
        ]);

        const approved = commandJson(runBash(fx, fill(
            runtimeBlock(source, "parax-design.ts run approve"),
            {
                "run-dir": runDir,
                "A|B|C": "B",
                "confirmed-feedback-summary": "Use B with inline validation.",
            },
        )));
        expect(approved).toMatchObject({
            runId: "image-run-prose",
            plan: basename(fx.planA),
        });
        expect(String(approved["imagePath"])).toContain("variant-B.png");
        expect(existsSync(join(runDir, "approved.json"))).toBe(true);
    });

    test("staging through mockups-render leaves the selected plan unchanged", () => {
        const fx = fixture();
        const before = readFileSync(fx.planA, "utf8");
        const result = runPublication(fx, fx.planA, "design-review-staged", "render");
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(readFileSync(fx.planA, "utf8")).toBe(before);

        const staged = outputValue(result.stdout, "PLAN_TEMP");
        expect(existsSync(staged)).toBe(true);
        expect(checkPlanArtifactShape(readFileSync(staged, "utf8"))).toEqual([]);
        expect(extractDesignEvidence(readFileSync(staged, "utf8")).designReviewRunId)
            .toBe("design-review-staged");
    });

    test("the complete production sequence publishes one validated design revision", () => {
        const fx = fixture();
        const result = runPublication(fx, fx.planA, "design-review-published", "publish");
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain(`PLAN_DESIGN_REVIEW_PUBLISHED=${fx.planA}`);

        const plan = readFileSync(fx.planA, "utf8");
        expect(checkPlanArtifactShape(plan)).toEqual([]);
        expect(extractDesignEvidence(plan)).toMatchObject({
            designReviewRunId: "design-review-published",
            approvedMockups: [{screen: "Checkout", runId: "image-run-a"}],
        });
        expect(plan.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(plan.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
        expect(existsSync(outputValue(result.stdout, "MOCKUPS_TEMP"))).toBe(false);
        expect(existsSync(outputValue(result.stdout, "PLAN_TEMP"))).toBe(false);
    });

    test("the selected plan target isolates publication when two plans share one branch", () => {
        const fx = fixture();
        const beforeB = readFileSync(fx.planB, "utf8");
        const first = runPublication(fx, fx.planA, "design-review-a", "publish");
        expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
        expect(readFileSync(fx.planB, "utf8")).toBe(beforeB);

        const afterA = readFileSync(fx.planA, "utf8");
        const second = runPublication(fx, fx.planB, "design-review-b", "publish");
        expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(0);
        expect(readFileSync(fx.planA, "utf8")).toBe(afterA);
        expect(extractDesignEvidence(readFileSync(fx.planB, "utf8")).designReviewRunId)
            .toBe("design-review-b");
    });

    test("a same-plan rerun replaces the owned design evidence instead of duplicating it", () => {
        const fx = fixture();
        expect(runPublication(fx, fx.planA, "design-review-one", "publish").status).toBe(0);
        writeFileSync(fx.mockups, MOCKUPS.replace("image-run-a", "image-run-b"));
        const rerun = runPublication(fx, fx.planA, "design-review-two", "publish");
        expect(rerun.status, `${rerun.stdout}\n${rerun.stderr}`).toBe(0);

        const plan = readFileSync(fx.planA, "utf8");
        expect(plan.match(/^## Approved Mockups$/gm)).toHaveLength(1);
        expect(plan.match(/<!-- parax-design-review-run:/g)).toHaveLength(1);
        expect(plan).not.toContain("design-review-one");
        expect(plan).not.toContain("image-run-a");
        expect(extractDesignEvidence(plan)).toMatchObject({
            designReviewRunId: "design-review-two",
            approvedMockups: [{runId: "image-run-b"}],
        });
    });

    test("post-publication ledger recovery appends only the missing plan-bound evidence", () => {
        const fx = fixture();
        expect(runPublication(fx, fx.planA, "design-review-recovery", "publish").status).toBe(0);
        const published = readFileSync(fx.planA, "utf8");
        const beforeLedger = reviewLog(fx, "read");
        expect(beforeLedger.status, beforeLedger.stderr).toBe(0);
        expect(reviewRecords(beforeLedger.stdout)).toEqual([]);

        const row = {
            type: "plan-design-review",
            plan: basename(fx.planA),
            ts: "2026-08-22T00:00:00.000Z",
            status: "clean",
            unresolved: 0,
            issues_found: 0,
            visual_status: "pass",
            design_review_run_id: "design-review-recovery",
            approved_mockup_run_ids: ["image-run-a"],
            commit: "fixture",
        };
        const write = reviewLog(fx, "write", `${JSON.stringify(row)}\n`);
        expect(write.status, write.stderr).toBe(0);
        expect(readFileSync(fx.planA, "utf8")).toBe(published);

        const afterLedger = reviewLog(fx, "read");
        expect(afterLedger.status, afterLedger.stderr).toBe(0);
        expect(reviewRecords(afterLedger.stdout)).toEqual([row]);
        const design = extractDesignEvidence(readFileSync(fx.planA, "utf8"));
        expect(design.designReviewRunId).toBe(row.design_review_run_id);
        expect(design.approvedMockups.map((mockup) => mockup.runId))
            .toEqual(row.approved_mockup_run_ids);
    });

    test("the production plan checker accepts the published result", () => {
        const fx = fixture();
        expect(runPublication(fx, fx.planA, "design-review-check", "publish").status).toBe(0);
        const rawCheck = spawnSync("bun", [PLAN_CLI, "check", fx.planA], {
            cwd: fx.root,
            encoding: "utf8",
            timeout: 20_000,
            env: fx.env,
        });
        const check: CommandResult = {
            status: rawCheck.status,
            stdout: String(rawCheck.stdout),
            stderr: String(rawCheck.stderr),
        };
        expect(check.status, check.stderr).toBe(0);
    });
});
