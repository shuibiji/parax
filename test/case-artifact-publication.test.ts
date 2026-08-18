/**
 * @fileoverview Plan-case drafts stay hidden until validation and publication.
 *
 * Tier: gate · Cost: free · Method: extract and execute production Bash in an isolated repo.
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan-case", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan-case", "SKILL.md");
const VALIDATOR = join(ROOT, "bin", "parax-case-validate.ts");
const VALID_CASE = `# Case — plan.md

### S1: Returns the saved value
Given a saved value exists
When the value is requested
Then the saved value is returned
`;
const dirs: string[] = [];

function markedBash(text: string, marker: string): string {
    const start = `# PARAX_${marker}_BEGIN`;
    const end = `# PARAX_${marker}_END`;
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    expect(from, `${start} missing`).toBeGreaterThanOrEqual(0);
    expect(to, `${end} missing`).toBeGreaterThan(from);
    return text.slice(from, to + end.length);
}

function values(stdout: string): Record<string, string> {
    return Object.fromEntries(stdout.trim().split("\n").filter(Boolean).map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
    }));
}

function fixture(): {root: string; home: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-case-publication-"));
    dirs.push(root);
    const home = join(root, "home");
    mkdirSync(home);
    const git = (...args: string[]) => {
        const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 10_000});
        expect(result.status, result.stderr).toBe(0);
    };
    git("init", "-b", "main");
    git("config", "user.name", "case fixture");
    git("config", "user.email", "case@fixture.test");
    writeFileSync(join(root, "README.md"), "# fixture\n");
    git("add", "README.md");
    git("commit", "-m", "seed");
    return {root, home};
}

function runBlock(
    fx: {root: string; home: string},
    block: string,
    extraEnv: Record<string, string> = {},
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.home, PARAX_ROOT: ROOT, ...extraEnv},
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

function failingMv(
    fx: {root: string; home: string},
): {env: Record<string, string>; trace: string} {
    const bin = join(fx.root, "failing-mv-bin");
    const trace = join(fx.root, "mv.trace");
    mkdirSync(bin);
    writeFileSync(
        join(bin, "mv"),
        `#!/bin/sh\nprintf '%s\n' "$@" > "$PARAX_MV_TRACE"\nexit 73\n`,
        {mode: 0o755},
    );
    return {
        env: {PATH: `${bin}:${process.env.PATH ?? ""}`, PARAX_MV_TRACE: trace},
        trace,
    };
}

function validate(path: string): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bun", [VALIDATOR, path], {
        encoding: "utf8",
        timeout: 20_000,
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan-case artifact publication", () => {
    test("a staged case stays hidden until the production publish step", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const generated = readFileSync(GENERATED, "utf8");
        const prepare = markedBash(template, "CASE_PREPARE_WRITE");
        const publish = markedBash(template, "CASE_PUBLISH");
        expect(markedBash(generated, "CASE_PREPARE_WRITE")).toBe(prepare);
        expect(markedBash(generated, "CASE_PUBLISH")).toBe(publish);
        expect(template.indexOf("# PARAX_CASE_PUBLISH_BEGIN"))
            .toBeGreaterThan(template.indexOf("## Step 4.5 — Completion Gate"));
        expect(template.indexOf("Standalone ledger write"))
            .toBeGreaterThan(template.indexOf("# PARAX_CASE_PUBLISH_END"));

        const fx = fixture();
        const preparedResult = runBlock(fx, prepare);
        expect(preparedResult.status, preparedResult.stderr).toBe(0);
        const prepared = values(preparedResult.stdout);
        const caseFile = prepared["CASE_FILE"]!;
        const caseTemp = prepared["CASE_TEMP"]!;
        const caseLock = prepared["CASE_LOCK"]!;
        const caseOriginal = prepared["CASE_ORIGINAL"]!;
        expect(caseTemp).toBe(`${caseFile}.partial`);
        expect(caseLock).toBe(`${caseFile}.lock`);
        expect(caseOriginal).toBe("no");
        expect(existsSync(caseLock)).toBe(true);

        writeFileSync(caseTemp, VALID_CASE);
        expect(existsSync(caseFile)).toBe(false);
        expect(validate(caseFile).stderr).toContain("UNREADABLE_CASE");
        expect(validate(caseTemp).stdout).toContain("VALID_CASE");

        const published = runBlock(fx, publish, {
            CASE_FILE: caseFile,
            CASE_TEMP: caseTemp,
            CASE_LOCK: caseLock,
            CASE_ORIGINAL: caseOriginal,
        });
        expect(published.status, published.stderr).toBe(0);
        expect(existsSync(caseTemp)).toBe(false);
        expect(existsSync(caseLock)).toBe(false);
        expect(readFileSync(caseFile, "utf8")).toBe(VALID_CASE);
    });

    test("an invalid replacement cannot damage the prior valid case", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const prepare = markedBash(template, "CASE_PREPARE_WRITE");
        const publish = markedBash(template, "CASE_PUBLISH");
        const fx = fixture();

        const first = values(runBlock(fx, prepare).stdout);
        writeFileSync(first["CASE_TEMP"]!, VALID_CASE);
        expect(runBlock(fx, publish, {
            CASE_FILE: first["CASE_FILE"]!,
            CASE_TEMP: first["CASE_TEMP"]!,
            CASE_LOCK: first["CASE_LOCK"]!,
            CASE_ORIGINAL: first["CASE_ORIGINAL"]!,
        }).status).toBe(0);
        const inode = statSync(first["CASE_FILE"]!).ino;

        const replacement = values(runBlock(fx, prepare).stdout);
        expect(replacement["CASE_ORIGINAL"]).toBe("yes");
        writeFileSync(replacement["CASE_TEMP"]!, "### S1: interrupted\nGiven only this line\n");
        const rejected = runBlock(fx, publish, {
            CASE_FILE: replacement["CASE_FILE"]!,
            CASE_TEMP: replacement["CASE_TEMP"]!,
            CASE_LOCK: replacement["CASE_LOCK"]!,
            CASE_ORIGINAL: replacement["CASE_ORIGINAL"]!,
        });
        expect(rejected.status).not.toBe(0);
        expect(rejected.stderr).toContain("INVALID_CASE");
        expect(readFileSync(replacement["CASE_FILE"]!, "utf8")).toBe(VALID_CASE);
        expect(statSync(replacement["CASE_FILE"]!).ino).toBe(inode);

        const updatedCase = VALID_CASE.replaceAll("saved value", "updated value");
        writeFileSync(replacement["CASE_TEMP"]!, updatedCase);
        const accepted = runBlock(fx, publish, {
            CASE_FILE: replacement["CASE_FILE"]!,
            CASE_TEMP: replacement["CASE_TEMP"]!,
            CASE_LOCK: replacement["CASE_LOCK"]!,
            CASE_ORIGINAL: replacement["CASE_ORIGINAL"]!,
        });
        expect(accepted.status, accepted.stderr).toBe(0);
        expect(readFileSync(replacement["CASE_FILE"]!, "utf8")).toBe(updatedCase);
        expect(statSync(replacement["CASE_FILE"]!).ino).not.toBe(inode);
        expect(existsSync(replacement["CASE_TEMP"]!)).toBe(false);
        expect(existsSync(replacement["CASE_LOCK"]!)).toBe(false);
    });
    test("a failed replacement rename preserves the prior case and recovery state", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const prepare = markedBash(template, "CASE_PREPARE_WRITE");
        const publish = markedBash(template, "CASE_PUBLISH");
        const fx = fixture();
        const first = values(runBlock(fx, prepare).stdout);
        writeFileSync(first["CASE_TEMP"]!, VALID_CASE);
        expect(runBlock(fx, publish, {
            CASE_FILE: first["CASE_FILE"]!,
            CASE_TEMP: first["CASE_TEMP"]!,
            CASE_LOCK: first["CASE_LOCK"]!,
            CASE_ORIGINAL: first["CASE_ORIGINAL"]!,
        }).status).toBe(0);
        const priorInode = statSync(first["CASE_FILE"]!).ino;

        const replacement = values(runBlock(fx, prepare).stdout);
        const updated = VALID_CASE.replaceAll("saved value", "updated value");
        writeFileSync(replacement["CASE_TEMP"]!, updated);
        const failure = failingMv(fx);
        const result = runBlock(fx, publish, {
            CASE_FILE: replacement["CASE_FILE"]!,
            CASE_TEMP: replacement["CASE_TEMP"]!,
            CASE_LOCK: replacement["CASE_LOCK"]!,
            CASE_ORIGINAL: replacement["CASE_ORIGINAL"]!,
            ...failure.env,
        });

        expect(readFileSync(failure.trace, "utf8")).toBe(
            `--\n${replacement["CASE_TEMP"]!}\n${replacement["CASE_FILE"]!}\n`,
        );
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain("CASE: PUBLISH_FAILED");
        expect(result.stdout).not.toContain("CASE_PUBLISHED=");
        expect(readFileSync(replacement["CASE_FILE"]!, "utf8")).toBe(VALID_CASE);
        expect(statSync(replacement["CASE_FILE"]!).ino).toBe(priorInode);
        expect(readFileSync(replacement["CASE_TEMP"]!, "utf8")).toBe(updated);
        expect(existsSync(replacement["CASE_LOCK"]!)).toBe(true);
    });

    test("a published case reports a lock cleanup failure", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const prepare = markedBash(template, "CASE_PREPARE_WRITE");
        const publish = markedBash(template, "CASE_PUBLISH");
        const fx = fixture();
        const prepared = values(runBlock(fx, prepare).stdout);
        writeFileSync(prepared["CASE_TEMP"]!, VALID_CASE);
        writeFileSync(join(prepared["CASE_LOCK"]!, "blocker"), "keep lock non-empty\n");

        const result = runBlock(fx, publish, {
            CASE_FILE: prepared["CASE_FILE"]!,
            CASE_TEMP: prepared["CASE_TEMP"]!,
            CASE_LOCK: prepared["CASE_LOCK"]!,
            CASE_ORIGINAL: prepared["CASE_ORIGINAL"]!,
        });
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain("CASE: PUBLISHED_LOCK_REMAINS");
        expect(result.stdout).not.toContain("CASE_PUBLISHED=");
        expect(readFileSync(prepared["CASE_FILE"]!, "utf8")).toBe(VALID_CASE);
        expect(existsSync(prepared["CASE_TEMP"]!)).toBe(false);
        expect(existsSync(prepared["CASE_LOCK"]!)).toBe(true);
    });

});
