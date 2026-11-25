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
 * 分段清单行
 */
interface ManifestRow {
    id: string;
    file: string;
    title: string;
    trigger: string;
}

// 清单只负责登记分段，不承载机器判定谓词
const FORBIDDEN_MANIFEST_KEYS = ["applies_when", "required_for"] as const;

/**
 * 读取并校验分段清单
 * @param root 仓库根目录
 * @param skill Skill 名称
 * @returns 分段文件和校验错误
 */
function readManifest(root: string, skill: string): {files: string[]; errors: string[]} {
    const raw = readFileSync(join(root, "skills", skill, "sections", "manifest.json"), "utf8");
    const parsed = JSON.parse(raw) as {skill?: unknown; sections?: unknown};
    const errors: string[] = [];
    if (parsed.skill !== skill) {
        errors.push(`manifest skill field is not "${skill}"`);
    }
    if (!Array.isArray(parsed.sections)) {
        errors.push("manifest sections is not an array");
        return {files: [], errors};
    }
    const files: string[] = [];
    const seen = new Set<string>();
    const seenIds = new Set<string>();
    parsed.sections.forEach((row, index) => {
        const manifestRow = row as Partial<ManifestRow> & Record<string, unknown>;
        for (const field of ["id", "file", "title", "trigger"] as const) {
            if (typeof manifestRow[field] !== "string" || manifestRow[field]!.length === 0) {
                errors.push(`manifest row ${index} has malformed ${field}`);
            }
        }
        for (const key of FORBIDDEN_MANIFEST_KEYS) {
            if (key in manifestRow) {
                errors.push(`manifest row ${index} carries a machine predicate "${key}" — manifest is passive; the STOP directive in the skeleton is the only source of truth`);
            }
        }
        if (typeof manifestRow.file === "string" && manifestRow.file.length > 0) {
            if (seen.has(manifestRow.file)) {
                errors.push(`manifest lists ${manifestRow.file} twice`);
            }
            seen.add(manifestRow.file);
            files.push(manifestRow.file);
        }
        if (typeof manifestRow.id === "string" && manifestRow.id.length > 0) {
            if (seenIds.has(manifestRow.id)) {
                errors.push(`manifest reuses section id "${manifestRow.id}"`);
            }
            seenIds.add(manifestRow.id);
        }
    });
    return {files, errors};
}

/**
 * 查找没有模板来源的已生成分段
 * @param root 仓库根目录
 * @returns 孤儿分段错误
 */
export function checkSectionOrphans(root: string): string[] {
    const failures: string[] = [];
    for (const skill of discoverCarvedSkills(root)) {
        const dir = join(root, "skills", skill, "sections");
        const entries = readdirSync(dir);
        const templates = new Set(entries.filter((file) => file.endsWith(".md.tmpl")));
        for (const markdown of entries.filter((file) =>
            file.endsWith(".md") && !file.endsWith(".md.tmpl")
        )) {
            if (!templates.has(`${markdown}.tmpl`)) {
                failures.push(`${skill}: generated orphan — sections/${markdown} has no ${markdown}.tmpl source`);
            }
        }
    }
    return failures;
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

    let manifest: string[] = [];
    try {
        const parsed = readManifest(root, guard.skill);
        manifest = parsed.files;
        failures.push(...parsed.errors);
    } catch (error) {
        failures.push(`cannot read manifest: ${(error as Error).message}`);
    }
    if (JSON.stringify(manifest) !== JSON.stringify(guard.expectedSections)) {
        failures.push(`manifest section order differs: ${JSON.stringify(manifest)}`);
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
            if (!section.slice(0, 240).includes("AUTO-GENERATED")) {
                failures.push(`section is hand-edited (no AUTO-GENERATED header): ${file}`);
            }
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
