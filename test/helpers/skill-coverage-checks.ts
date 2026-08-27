/**
 * @fileoverview 检查 Skill 覆盖登记和分段结构的完整性
 */
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {SKILL_COVERAGE, CARVED_SKILLS} from "./skill-coverage-registry.ts";

/**
 * 发现生成后的 Skill 目录
 * @param root 仓库根目录
 * @returns Skill 名称
 */
export function discoverSkills(root: string): string[] {
    const dir = join(root, "skills");
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir, {withFileTypes: true})
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .filter((e) => existsSync(join(dir, e.name, "SKILL.md")))
        .map((e) => e.name)
        .sort();
}

/**
 * 发现包含分段模板的 Skill
 * @param root 仓库根目录
 * @returns 分段 Skill 名称
 */
export function discoverCarvedSkills(root: string): string[] {
    return discoverSkills(root).filter((skill) => {
        const sections = join(root, "skills", skill, "sections");
        if (!existsSync(sections)) {
            return false;
        }
        return readdirSync(sections).some((file) => file.endsWith(".md.tmpl"));
    });
}

/**
 * 校验 Skill 覆盖登记与磁盘产物是否一致
 * @param root 仓库根目录
 * @returns 校验错误列表
 */
export function checkRegistryCompleteness(root: string): string[] {
    const failures: string[] = [];
    const onDisk = new Set(discoverSkills(root));
    const registered = new Set(SKILL_COVERAGE.map((c) => c.skill));

    for (const skill of onDisk) {
        if (!registered.has(skill)) {
            failures.push(
                `Skill exists on disk but is not registered: ${skill}; ` +
                "add it to test/helpers/skill-coverage-registry.ts",
            );
        }
    }
    for (const skill of registered) {
        if (!onDisk.has(skill)) {
            failures.push(`Registered Skill is missing on disk: ${skill}`);
        }
    }

    // 每条登记都必须提供可执行的覆盖依据
    for (const entry of SKILL_COVERAGE) {
        if (!entry.reason.trim()) {
            failures.push(`${entry.skill}/${entry.mode}: reason is empty`);
        }
        if (entry.kind === "external") {
            if (!entry.externalTest) {
                failures.push(`${entry.skill}/${entry.mode}: external coverage is missing externalTest`);
            } else if (!existsSync(join(root, entry.externalTest))) {
                failures.push(
                    `${entry.skill}/${entry.mode}: externalTest file is missing: ${entry.externalTest}`,
                );
            }
        }
        const needsTier = entry.kind !== "static";
        if (needsTier && !entry.tier) {
            failures.push(
                `${entry.skill}/${entry.mode}: ${entry.kind} coverage is missing a tier`,
            );
        }
        if (!needsTier && entry.tier) {
            failures.push(
                `${entry.skill}/${entry.mode}: static coverage must not set tier=${entry.tier}`,
            );
        }
    }

    // 分段登记决定哪些 Skill 必须验证分段读取
    const carvedOnDisk = new Set(discoverCarvedSkills(root));
    for (const skill of carvedOnDisk) {
        if (!CARVED_SKILLS.includes(skill)) {
            failures.push(`Sectioned Skill is missing from CARVED_SKILLS: ${skill}`);
        }
    }
    for (const skill of CARVED_SKILLS) {
        if (!carvedOnDisk.has(skill)) {
            failures.push(`CARVED_SKILLS entry is not sectioned on disk: ${skill}`);
        }
    }

    return failures;
}

/**
 * 校验单个 Skill 产物的最低结构要求
 * @param root 仓库根目录
 * @param skill Skill 名称
 * @returns 校验错误列表
 */
export function checkSkillFloor(root: string, skill: string): string[] {
    const failures: string[] = [];
    const path = join(root, "skills", skill, "SKILL.md");

    let content: string;
    try {
        content = readFileSync(path, "utf8");
    } catch (error) {
        return [`${skill}: cannot read SKILL.md: ${(error as Error).message}`];
    }

    if (!content.startsWith("---\n")) {
        failures.push(`${skill}: frontmatter opening is missing`);
        return failures;
    }
    const frontmatterEnd = content.indexOf("\n---", 4);
    if (frontmatterEnd < 0) {
        failures.push(`${skill}: frontmatter closing marker is missing`);
        return failures;
    }
    const frontmatter = content.slice(4, frontmatterEnd);
    const body = content.slice(frontmatterEnd + 5).trim();

    if (!/^name:\s*\S/m.test(frontmatter)) {
        failures.push(`${skill}: frontmatter name is missing`);
    }
    if (!/^description:\s*(\S|\|)/m.test(frontmatter)) {
        failures.push(`${skill}: frontmatter description is missing`);
    }
    if (!body.slice(0, 240).includes("AUTO-GENERATED")) {
        failures.push(`${skill}: SKILL.md is missing the AUTO-GENERATED marker`);
    }
    if (body.length < 200) {
        // 正文下限按 UTF-16 字符数计算
        failures.push(`${skill}: body has ${body.length} characters, below the minimum of 200`);
    }
    const leaks = content.match(/\{\{[A-Z_]+(?::[\w-]+)?\}\}/g);
    if (leaks) {
        failures.push(
            `${skill}: ${leaks.length} unresolved placeholders: ${leaks.slice(0, 3).join(", ")}` +
            `${leaks.length > 3 ? " ..." : ""}`,
        );
    }

    return failures;
}

/**
 * 校验分段 Skill 的模板、产物和骨架引用
 * @param root 仓库根目录
 * @param skill Skill 名称
 * @returns 校验错误列表
 */
export function checkCarvedSkill(root: string, skill: string): string[] {
    const failures: string[] = [];
    const skillDir = join(root, "skills", skill);
    const secDir = join(skillDir, "sections");

    let skeleton: string;
    try {
        skeleton = readFileSync(join(skillDir, "SKILL.md"), "utf8");
    } catch (error) {
        return [`${skill}: cannot read the Skill skeleton: ${(error as Error).message}`];
    }

    if (!existsSync(secDir)) {
        return [`${skill}: sectioned Skill has no sections directory`];
    }

    const templates = readdirSync(secDir).filter((file) => file.endsWith(".md.tmpl"));
    if (templates.length === 0) {
        failures.push(`${skill}: sections directory has no .md.tmpl files`);
    }

    for (const template of templates) {
        const rendered = template.replace(/\.tmpl$/, "");
        const renderedPath = join(secDir, rendered);
        if (!existsSync(renderedPath)) {
            failures.push(`${skill}: ${template} has no rendered product ${rendered}`);
            continue;
        }
        if (!skeleton.includes(`sections/${rendered}`)) {
            failures.push(`${skill}: skeleton does not reference sections/${rendered}`);
        }
    }

    return failures;
}
