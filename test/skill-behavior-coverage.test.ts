/**
 * @fileoverview 验证全部 Skill 的行为覆盖登记和 Unfreeze 真实命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {writeFreezeBoundary} from "../lib/freeze-policy.ts";
import {
    SKILL_BEHAVIOR_COVERAGE,
    validateSkillBehaviorCoverage,
} from "./helpers/skill-behavior-registry.ts";

const ROOT = join(import.meta.dir, "..");
const homes: string[] = [];

/**
 * 执行 Unfreeze Skill 引用的 TypeScript 命令
 * @param home 隔离主目录
 * @returns 子进程结果
 */
function runUnfreeze(home: string): ReturnType<typeof Bun.spawnSync> {
    const skill = readFileSync(join(ROOT, "skills", "unfreeze", "SKILL.md"), "utf8");
    expect(skill).toMatch(/bin\/parax-freeze\.ts"\s+clear/);
    return Bun.spawnSync([
        process.execPath,
        join(ROOT, "bin", "parax-freeze.ts"),
        "clear",
    ], {
        env: {
            ...process.env,
            HOME: home,
            TMPDIR: home,
            PARAX_PROJECT_SLUG: "fixture",
            PARAX_STATE_ROOT: join(home, ".parax"),
            SLUG: "fixture",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
}

afterEach(() => {
    for (const home of homes.splice(0)) {
        rmSync(home, {recursive: true, force: true});
    }
});

describe("skill behavior coverage", () => {
    test("all 29 on-disk skills have real behavior coverage", () => {
        // 同一 Skill 的多个阶段可以分别登记行为证据
        const covered = new Set(SKILL_BEHAVIOR_COVERAGE.map((entry) => entry.skill));
        expect(covered.size).toBe(29);
        expect(validateSkillBehaviorCoverage(ROOT)).toEqual([]);
    });

    test("three design entry registrations resolve to their current behavioral tests", () => {
        const skills = ["plan-design-review", "design-consultation", "design-shotgun"];
        const entries = SKILL_BEHAVIOR_COVERAGE.filter((entry) => skills.includes(entry.skill));
        expect(new Set(entries.map((entry) => entry.skill)).size).toBe(3);
        const errors = validateSkillBehaviorCoverage(ROOT);
        expect(errors.filter((error) => skills.some((skill) => error.startsWith(`${skill}:`))))
            .toEqual([]);
    });

    test("unfreeze removes active state and is idempotent", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-unfreeze-home-"));
        homes.push(home);
        const stateRoot = join(home, ".parax");
        const boundary = join(home, "project");
        mkdirSync(boundary, {recursive: true});
        const written = writeFreezeBoundary("fixture", boundary, home, {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
        });

        const cleared = runUnfreeze(home);
        expect(cleared.exitCode).toBe(0);
        expect(JSON.parse(cleared.stdout!.toString())).toMatchObject({
            changed: true,
            removed: "valid",
            boundary: `${boundary}/`,
        });
        expect(existsSync(written.path)).toBe(false);

        const repeated = runUnfreeze(home);
        expect(repeated.exitCode).toBe(0);
        expect(JSON.parse(repeated.stdout!.toString())).toMatchObject({
            changed: false,
            removed: "absent",
            boundary: null,
        });
    });
});
