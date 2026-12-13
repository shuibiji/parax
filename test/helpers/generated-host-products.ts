/**
 * @fileoverview 为静态测试提供临时生成的 Codex 和 AGY 产物
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {externalSkillName} from "../../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "../..");
const OUTPUT_ROOT = mkdtempSync(join(tmpdir(), "parax-products-"));
const HOME = join(OUTPUT_ROOT, "home");
const SKILLS_ROOT = join(OUTPUT_ROOT, ".agents", "skills");
const AGY_OUTPUT = join(OUTPUT_ROOT, "agy");
const AGY_SKILLS = join(AGY_OUTPUT, ".gemini/config/plugins/parax/skills");

mkdirSync(HOME, {recursive: true});

/**
 * 在隔离目录生成宿主产物
 * @param host 目标宿主
 * @param output 输出根目录
 * @param skills 生成的 Skill 目录
 */
function generate(host: string, output: string, skills: string) {
    const generated = spawnSync("bun", [join(ROOT, "scripts", "gen-skill-docs.ts")], {
        cwd: ROOT,
        encoding: "utf8",
        env: {...process.env, HOME, PARAX_HOST: host, PARAX_GENERATED_ROOT: output},
        timeout: 120_000,
    });
    if (generated.status !== 0 || !existsSync(skills)) {
        const detail = `${generated.stdout ?? ""}${generated.stderr ?? ""}`;
        rmSync(OUTPUT_ROOT, {recursive: true, force: true});
        throw new Error(`could not generate temporary ${host} products:\n${detail}`);
    }
}

generate("codex", OUTPUT_ROOT, SKILLS_ROOT);

/**
 * 首次使用时生成 AGY 插件并返回 Skill 目录
 */
export function agySkillsRoot(): string {
    if (!existsSync(AGY_SKILLS)) {
        generate("agy", AGY_OUTPUT, AGY_SKILLS);
    }
    return AGY_SKILLS;
}

/**
 * 按入口中的链接顺序读取 AGY 正文
 * @param skill 内部 Skill 名称
 */
export function agySkillText(skill: string): string {
    const dir = join(agySkillsRoot(), externalSkillName(skill));
    const entry = readFileSync(join(dir, "SKILL.md"), "utf8");
    const parts = [...entry.matchAll(/\]\((references\/part-\d+\.md)\)/g)];
    return parts.length ? parts.map(match => readFileSync(join(dir, match[1]!), "utf8")).join("") : entry;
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
