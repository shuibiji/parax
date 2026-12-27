/**
 * @fileoverview 校验分段 Skill 的骨架、清单和完整性
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {CARVE_GUARDS, type CarveGuard} from "./skill-coverage-registry.ts";

const STOP = "> **STOP.**";

/**
 * 查找仓库中已分段的 Skill
 * @param root 仓库根目录
 * @returns Skill 名称列表
 */
export function discoverCarvedSkills(root: string): string[] {
    const skillsDir = join(root, "skills");
    return readdirSync(skillsDir, {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) => existsSync(join(skillsDir, name, "sections", "manifest.json")))
        .sort();
}

/**
 * 读取 Skill 骨架
 * @param root 仓库根目录
 * @param skill Skill 名称
 * @returns 骨架正文
 */
function readSkeleton(root: string, skill: string): string {
    return readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
}

/**
 * 合并骨架和登记在册的分段正文
 * @param root 仓库根目录
 * @param skill Skill 名称
 * @param sections 分段文件名
 * @returns 合并后的正文
 */
function readUnion(root: string, skill: string, sections: readonly string[]): string {
    let text = readSkeleton(root, skill);
    const sectionsDir = join(root, "skills", skill, "sections");
    for (const file of sections) {
        const path = join(sectionsDir, file);
        if (existsSync(path)) {
            text += `\n${readFileSync(path, "utf8")}`;
        }
    }
    return text;
}

/**
 * 提取骨架 STOP 指令引用的分段文件
 * @param skeleton Skill 骨架正文
 * @returns 分段文件名
 */
function stopFiles(skeleton: string): string[] {
    return [...skeleton.matchAll(/^> \*\*STOP\.\*\*.*?\/sections\/([A-Za-z0-9._-]+)`/gm)]
        .map((match) => match[1]!);
}

/**
 * 校验一个分段 Skill 的清单和执行顺序
 * @param root 仓库根目录
 * @param guard 分段守卫配置
 * @returns 校验错误
 */
export function checkCarveOrdering(root: string, guard: CarveGuard): string[] {
    const failures: string[] = [];
    let skeleton: string;
    try {
        skeleton = readSkeleton(root, guard.skill);
    } catch (error) {
        return [`cannot read ${guard.skill}/SKILL.md: ${(error as Error).message}`];
    }
    const union = readUnion(root, guard.skill, guard.expectedSections);

    if (!skeleton.includes("## Section index")) {
        failures.push("skeleton is missing the Section index");
    }
    const actualStops = stopFiles(skeleton);
    if (actualStops.length === 0) {
        failures.push("skeleton has no STOP-Read directive");
    }

    try {
        const raw = readFileSync(join(root, "skills", guard.skill, "sections", "manifest.json"), "utf8");
        const manifest = JSON.parse(raw) as {sections: {file: string}[]};
        // 逐行保留清单顺序，字段和模板由清单一致性测试核对
        const files = manifest.sections.map(section => section.file);
        if (JSON.stringify(files) !== JSON.stringify(guard.expectedSections)) {
            failures.push(`manifest section order differs: ${JSON.stringify(files)}`);
        }
    } catch (error) {
        failures.push(`cannot read manifest: ${(error as Error).message}`);
    }
    for (const file of actualStops) {
        if (!guard.expectedSections.includes(file)) {
            failures.push(`STOP-Read points at an unregistered section: ${file}`);
        }
    }
    const strayStops = (skeleton.match(/^> \*\*STOP\.\*\*/gm) ?? []).length - actualStops.length;
    if (strayStops > 0) {
        failures.push(`${strayStops} STOP directive(s) do not name a plugin-root section path`);
    }
    const children = Object.values(guard.nestedSections ?? {}).flat();
    const topLevel = guard.expectedSections.filter((file) => !children.includes(file));
    if (JSON.stringify(actualStops) !== JSON.stringify(topLevel)) {
        failures.push(`STOP-Read order differs: ${JSON.stringify(actualStops)}`);
    }

    for (const file of guard.expectedSections) {
        const sectionPath = join(root, "skills", guard.skill, "sections", file);
        if (!existsSync(sectionPath)) {
            failures.push(`section file missing: ${file}`);
        } else {
            const section = readFileSync(sectionPath, "utf8");
            const nestedStops = stopFiles(section);
            if (JSON.stringify(nestedStops) !== JSON.stringify(guard.nestedSections?.[file] ?? [])) {
                failures.push(`${file}: nested STOP-Read order differs: ${JSON.stringify(nestedStops)}`);
            }
        }
    }

    for (const anchor of guard.staticInvariants.mustStayInSkeleton) {
        if (!skeleton.includes(anchor)) {
            failures.push(`mustStayInSkeleton anchor missing: ${anchor}`);
        }
    }

    const firstStop = skeleton.indexOf(STOP);
    for (const anchor of guard.staticInvariants.mustPrecedeStop) {
        const position = skeleton.indexOf(anchor);
        if (position < 0) {
            failures.push(`mustPrecedeStop anchor missing: ${anchor}`);
        } else if (firstStop >= 0 && position > firstStop) {
            failures.push(`mustPrecedeStop anchor appears after first STOP: ${anchor}`);
        }
    }

    for (const marker of guard.staticInvariants.mustMoveToSection) {
        if (skeleton.includes(marker)) {
            failures.push(`mustMoveToSection marker is still in skeleton: ${marker}`);
        }
        if (!union.includes(marker)) {
            failures.push(`mustMoveToSection marker is absent from union: ${marker}`);
        }
    }

    const gate = guard.staticInvariants.gateAfterStop;
    if (gate) {
        const lastStop = skeleton.lastIndexOf(STOP);
        const gatePosition = skeleton.lastIndexOf(gate);
        if (gatePosition < 0) {
            failures.push(`gateAfterStop marker missing: ${gate}`);
        } else if (lastStop >= 0 && gatePosition < lastStop) {
            failures.push(`gateAfterStop marker appears before last STOP: ${gate}`);
        }
    }

    return failures;
}

/**
 * 校验分段 Skill 与守卫登记表是否完整对应
 * @param root 仓库根目录
 * @returns 校验错误
 */
export function checkCarveCompleteness(root: string): string[] {
    const failures: string[] = [];
    const discovered = new Set(discoverCarvedSkills(root));
    const registered = new Set(Object.keys(CARVE_GUARDS));

    for (const skill of discovered) {
        if (!registered.has(skill)) {
            failures.push(`carved on disk but not registered: ${skill}`);
        }
    }
    for (const skill of registered) {
        if (!discovered.has(skill)) {
            failures.push(`registered but not carved on disk: ${skill}`);
        }
    }
    for (const [skill, guard] of Object.entries(CARVE_GUARDS)) {
        if (guard.expectedSections.length === 0) {
            failures.push(`${skill}: expectedSections is empty`);
        }
        if (guard.requiredReads.length === 0) {
            failures.push(`${skill}: requiredReads is empty`);
        }
        for (const file of guard.requiredReads) {
            if (!guard.expectedSections.includes(file)) {
                failures.push(`${skill}: requiredRead is not expected: ${file}`);
            }
        }
        if (guard.behavioral === "external") {
            if (!guard.externalTest) {
                failures.push(`${skill}: external behavior has no test path`);
            } else if (!existsSync(join(root, guard.externalTest))) {
                failures.push(`${skill}: external test is missing: ${guard.externalTest}`);
            }
        }
    }
    return failures;
}
