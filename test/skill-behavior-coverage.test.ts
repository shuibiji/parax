import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    SKILL_BEHAVIOR_COVERAGE,
    validateSkillBehaviorCoverage,
} from "./helpers/skill-behavior-registry.ts";

const ROOT = join(import.meta.dir, "..");
const homes: string[] = [];

function runUnfreeze(home: string): ReturnType<typeof Bun.spawnSync> {
    const skill = readFileSync(join(ROOT, "skills", "unfreeze", "SKILL.md"), "utf8");
    const shellBlock = /## Clear the boundary[\s\S]*?```bash\n([\s\S]*?)\n```/.exec(skill)?.[1];
    if (!shellBlock) throw new Error("unfreeze skill is missing its published Bash command");
    return Bun.spawnSync(["bash", "-c", shellBlock], {
        env: {...process.env, HOME: home},
        stdout: "pipe",
        stderr: "pipe",
    });
}

afterEach(() => {
    for (const home of homes.splice(0)) rmSync(home, {recursive: true, force: true});
});

describe("skill behavior coverage", () => {
    test("all 26 on-disk skills have real behavior coverage", () => {
        // 一个 skill 可以有多条（同一流程的不同阶段各有自己的观察点），
        // 所以数的是**去重后的 skill 数**，不是条目总数。
        const covered = new Set(SKILL_BEHAVIOR_COVERAGE.map((entry) => entry.skill));
        expect(covered.size).toBe(26);
        expect(validateSkillBehaviorCoverage(ROOT)).toEqual([]);
    });

    test("unfreeze removes active state and is idempotent", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-unfreeze-home-"));
        homes.push(home);
        const state = join(home, ".parax", "freeze-dir.txt");
        mkdirSync(join(home, ".parax"));
        writeFileSync(state, "/tmp/project\n");

        const cleared = runUnfreeze(home);
        expect(cleared.exitCode).toBe(0);
        expect(cleared.stdout!.toString()).toContain("Freeze boundary cleared (was: /tmp/project)");
        expect(existsSync(state)).toBe(false);

        const repeated = runUnfreeze(home);
        expect(repeated.exitCode).toBe(0);
        expect(repeated.stdout!.toString()).toContain("No freeze boundary was set.");
    });
});
