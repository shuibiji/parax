/**
 * @fileoverview 对一个持续存在的计划执行 plan-case 发布命令。
 *
 * 层级：gate · 成本：免费 · 方法：从生成散文中提取 Bash，并在隔离 HOME 中运行。
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {extractCaseReport} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan-case", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan-case", "SKILL.md");
const dirs: string[] = [];
const VALID_CASE = [
    "### S1: Returns the saved value",
    "Given a saved value exists",
    "When the value is requested",
    "Then the saved value is returned",
    "",
].join("\n");

function publicationBlock(text: string): string {
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
    const found = blocks.filter((block) => block.includes("parax-plan-artifact.ts case-replace"));
    expect(found, "expected one production CASE publication block").toHaveLength(1);
    return found[0]!;
}

function fixture(): {root: string; home: string; plan: string; body: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-case-publication-"));
    dirs.push(root);
    const home = join(root, "home");
    mkdirSync(home);
    const plan = join(root, "plan.md");
    const body = join(root, "case-body.md");
    writeFileSync(plan, [
        "# Plan",
        "",
        "## Problem Statement",
        "Build it.",
        "",
        "## PARAX REVIEW REPORT",
        "",
        "NO UNRESOLVED DECISIONS",
        "",
    ].join("\n"));
    writeFileSync(body, VALID_CASE);
    return {root, home, plan, body};
}

function run(fx: ReturnType<typeof fixture>, block: string) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_ROOT: ROOT,
            PLAN_FILE: fx.plan,
            CASE_TEMP: fx.body,
        },
    });
}

afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true});
});

describe("embedded CASE publication", () => {
    test("template and generated product execute the same publication block", () => {
        const fromTemplate = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        expect(publicationBlock(readFileSync(GENERATED, "utf8"))).toBe(fromTemplate);

        const fx = fixture();
        const before = readFileSync(fx.plan, "utf8");
        expect(extractCaseReport(before)).toBeNull();
        const result = run(fx, fromTemplate);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain(`CASE_PUBLISHED_IN_PLAN=${fx.plan}`);
        expect(existsSync(fx.body)).toBe(false);
        expect(extractCaseReport(readFileSync(fx.plan, "utf8"))).toBe(VALID_CASE);
        expect(readFileSync(fx.plan, "utf8")).toMatch(
            /## PARAX REVIEW REPORT[\s\S]*## PARAX CASE REPORT[\s\S]*$/,
        );
    });

    test("an invalid staged body leaves the current plan unchanged", () => {
        const fx = fixture();
        const block = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        const before = readFileSync(fx.plan, "utf8");
        writeFileSync(fx.body, "### S1: Incomplete\nGiven input\nWhen it runs\n");
        const result = run(fx, block);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("INVALID_CASE");
        expect(readFileSync(fx.plan, "utf8")).toBe(before);
        expect(existsSync(fx.body)).toBe(true);
    });

    test("staging a rerun cannot expose a partial replacement", () => {
        const fx = fixture();
        const block = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        expect(run(fx, block).status).toBe(0);
        const published = readFileSync(fx.plan, "utf8");
        const replacement = join(fx.root, "replacement.md");
        writeFileSync(replacement, VALID_CASE.replaceAll("saved value", "updated value"));
        expect(readFileSync(fx.plan, "utf8")).toBe(published);
        expect(extractCaseReport(published)).toBe(VALID_CASE);
    });

    test("a same-plan rerun replaces the one current CASE", () => {
        const fx = fixture();
        const block = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        expect(run(fx, block).status).toBe(0);
        const replacement = join(fx.root, "replacement.md");
        const updated = VALID_CASE.replaceAll("saved value", "updated value");
        writeFileSync(replacement, updated);
        fx.body = replacement;
        const second = run(fx, block);
        expect(second.status, second.stderr).toBe(0);
        const plan = readFileSync(fx.plan, "utf8");
        expect(extractCaseReport(plan)).toBe(updated);
        expect(plan.match(/^## PARAX CASE REPORT$/gm)).toHaveLength(1);
    });
});
