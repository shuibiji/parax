/**
 * @fileoverview Planning-review records identify the exact plan body they reviewed.
 *
 * Tier: gate · Cost: free · Method: execute production fingerprint and ledger CLIs on disk.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    appendFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

interface Fixture {
    home: string;
    repo: string;
    plan: string;
    env: Record<string, string | undefined>;
}

function output(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

function run(fx: Fixture, argv: string[], stdin?: string): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(argv, {
        cwd: fx.repo,
        env: fx.env,
        stdin: stdin === undefined ? undefined : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: output(result.stdout),
        stderr: output(result.stderr),
    };
}

function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-review-interruption-"));
    roots.push(root);
    const home = join(root, "home");
    const repo = join(root, "repo");
    mkdirSync(home);
    mkdirSync(repo);
    const env = {...process.env, HOME: home, PARAX_ROOT: ROOT};
    const bare: Fixture = {home, repo, plan: "", env};
    for (const args of [
        ["init", "-b", "main"],
        ["config", "user.name", "parax test"],
        ["config", "user.email", "test@parax.invalid"],
    ]) {
        const result = run(bare, ["git", ...args]);
        expect(result.status, result.stderr).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    for (const args of [["add", "README.md"], ["commit", "-m", "fixture"]]) {
        const result = run(bare, ["git", ...args]);
        expect(result.status, result.stderr).toBe(0);
    }
    const slug = run(bare, ["bun", join(ROOT, "bin/parax-slug.ts")]).stdout.trim();
    const project = join(home, ".parax", "projects", slug);
    mkdirSync(project, {recursive: true});
    const plan = join(project, "tester-main-plan-20260818-000000.md");
    writeFileSync(plan, "## Problem Statement\nKeep review evidence tied to this body.\n");
    return {...bare, plan};
}

function fingerprint(fx: Fixture, type = "plan-eng-review"): string {
    const result = run(fx, ["bun", join(ROOT, "bin/parax-plan-fingerprint.ts"), type, fx.plan]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toMatch(/^[a-f0-9]{64}$/);
    return result.stdout.trim();
}

function writeReview(fx: Fixture): void {
    const head = run(fx, ["git", "rev-parse", "--short", "HEAD"]).stdout.trim();
    const record = {
        type: "plan-review",
        plan: basename(fx.plan),
        ts: new Date().toISOString(),
        status: "clean",
        issues_found: 0,
        unresolved: 0,
        commit: head,
    };
    const result = run(
        fx,
        ["bun", join(ROOT, "bin/parax-review-log.ts"), "write"],
        JSON.stringify(record),
    );
    expect(result.status, result.stderr).toBe(0);
}

function records(fx: Fixture): Array<Record<string, unknown>> {
    const result = run(fx, ["bun", join(ROOT, "bin/parax-review-log.ts"), "read"]);
    expect(result.status, result.stderr).toBe(0);
    const body = result.stdout.split("\n---HEAD---\n")[0] ?? "";
    return JSON.parse(body) as Array<Record<string, unknown>>;
}

function ledgerPath(fx: Fixture): string {
    return join(dirname(fx.plan), "main-reviews.jsonl");
}

function coverageProblems(text: string, recordType: string): string[] {
    const normalized = text.replace(/\s+/g, " ");
    const problems: string[] = [];
    if (!normalized.includes("plan_body_sha256")) {
        problems.push(`${recordType} consumer does not read the reviewed plan fingerprint`);
    }
    if (!normalized.includes("parax-plan-fingerprint.ts")) {
        problems.push(`${recordType} consumer does not fingerprint the current plan body`);
    }
    if (!normalized.match(/mismatch|does not match|different plan body|body changed/i)) {
        problems.push(`${recordType} consumer does not reject mismatched plan evidence`);
    }
    return problems;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("planning-review interruption recovery", () => {
    test("the report is excluded but any plan-body edit changes the fingerprint", () => {
        const fx = fixture();
        const before = fingerprint(fx);
        appendFileSync(fx.plan, "\n## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n");
        expect(fingerprint(fx)).toBe(before);
        const directionBeforeEngineering = fingerprint(fx, "plan-review");
        appendFileSync(fx.plan, "\n## Failure Modes\nNo new failures.\n");
        expect(fingerprint(fx, "plan-review")).toBe(directionBeforeEngineering);
        writeFileSync(
            fx.plan,
            readFileSync(fx.plan, "utf8").replace("this body", "the changed body"),
        );
        expect(fingerprint(fx)).not.toBe(before);
    });

    test("a heading inside a code fence cannot hide later plan-body edits", () => {
        const fx = fixture();
        writeFileSync(
            fx.plan,
            [
                "## Problem Statement",
                "Keep the real body covered.",
                "",
                "```markdown",
                "## Failure Modes",
                "This heading is example data, not a plan section.",
                "```",
                "",
                "The reviewed direction continues after the example.",
                "",
            ].join("\n"),
        );
        const before = fingerprint(fx, "plan-review");
        writeFileSync(
            fx.plan,
            readFileSync(fx.plan, "utf8").replace("continues", "changes"),
        );
        expect(fingerprint(fx, "plan-review")).not.toBe(before);
    });

    test("the production ledger stamps the reviewed body and exposes an interrupted later edit", () => {
        const fx = fixture();
        const reviewed = fingerprint(fx);
        writeReview(fx);
        expect(records(fx)).toHaveLength(1);
        expect(records(fx)[0]?.["plan_body_sha256"]).toBe(reviewed);

        writeFileSync(fx.plan, "## Problem Statement\nAn interrupted review changed this body.\n");
        appendFileSync(ledgerPath(fx), '{"type":"plan-review","status":"clean"');

        const afterInterruption = records(fx);
        expect(afterInterruption).toHaveLength(1);
        expect(afterInterruption[0]?.["plan_body_sha256"]).not.toBe(fingerprint(fx));
    });

    for (const rel of [
        "skills/plan-eng-review/SKILL.md.tmpl",
        "skills/plan-case/SKILL.md.tmpl",
        "skills/implement/SKILL.md.tmpl",
        "skills/plan-eng-review/SKILL.md",
        "skills/plan-case/SKILL.md",
        "skills/implement/SKILL.md",
    ]) {
        test(`${rel} refuses review evidence for a different plan body`, () => {
            const recordType = rel.includes("plan-eng-review") ? "plan-review" : "plan-eng-review";
            expect(coverageProblems(readFileSync(join(ROOT, rel), "utf8"), recordType)).toEqual([]);
        });
    }

    test("Codex products retain the same plan-body coverage checks", () => {
        for (const skill of ["plan-eng-review", "plan-case", "implement"]) {
            const generated = buildExternalSkill(
                getHostConfig("codex"),
                skill,
                join(ROOT, "skills", skill, "SKILL.md.tmpl"),
                ROOT,
            ).files.find((file) => file.rel.endsWith("/SKILL.md"));
            expect(generated, `${skill} Codex product is missing`).toBeDefined();
            const recordType = skill === "plan-eng-review" ? "plan-review" : "plan-eng-review";
            expect(coverageProblems(generated!.content, recordType)).toEqual([]);
        }
    });

    test("the consumer check fails when the fingerprint field is removed", () => {
        const source = readFileSync(join(ROOT, "skills/implement/SKILL.md.tmpl"), "utf8");
        expect(coverageProblems(source.replaceAll("plan_body_sha256", "reviewed_body"), "plan-eng-review"))
            .toContain("plan-eng-review consumer does not read the reviewed plan fingerprint");
    });
});
