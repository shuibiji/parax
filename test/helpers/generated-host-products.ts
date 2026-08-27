/**
 * @fileoverview 为静态测试提供一次性 Codex 生成产物
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {externalSkillName} from "../../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "../..");
const OUTPUT_ROOT = mkdtempSync(join(tmpdir(), "parax-test-codex-products-"));
const HOME = join(OUTPUT_ROOT, "home");
const SKILLS_ROOT = join(OUTPUT_ROOT, ".agents", "skills");

mkdirSync(HOME, {recursive: true});
const generated = spawnSync("bun", [join(ROOT, "scripts", "gen-skill-docs.ts")], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
        ...process.env,
        HOME,
        PARAX_HOST: "codex",
        PARAX_GENERATED_ROOT: OUTPUT_ROOT,
    },
    timeout: 120_000,
});
if (generated.status !== 0 || !existsSync(SKILLS_ROOT)) {
    const detail = `${generated.stdout ?? ""}${generated.stderr ?? ""}`;
    rmSync(OUTPUT_ROOT, {recursive: true, force: true});
    throw new Error(`could not generate temporary Codex products:\n${detail}`);
}

process.once("exit", () => {
    rmSync(OUTPUT_ROOT, {recursive: true, force: true});
});

/**
 * 返回临时 Codex 产物根目录
 * @returns 生成器输出根目录
 */
export function codexOutputRoot(): string {
    return OUTPUT_ROOT;
}

/**
 * 返回临时 Codex Skill 根目录
 * @returns 带前缀的 Skill 目录
 */
export function codexSkillsRoot(): string {
    return SKILLS_ROOT;
}

/**
 * 返回指定 Codex Skill 的生成路径
 * @param skill 内部 Skill 名称
 * @returns 生成的 SKILL.md 路径
 */
export function codexSkillPath(skill: string): string {
    return join(SKILLS_ROOT, externalSkillName(skill), "SKILL.md");
}

/**
 * 列出生成的 Codex Skill 名称
 * @returns 排序后的外部 Skill 名称
 */
export function codexSkillNames(): string[] {
    return readdirSync(SKILLS_ROOT).sort();
}
