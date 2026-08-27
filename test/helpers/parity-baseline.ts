/**
 * @fileoverview 捕获并检查 Skill 产物的尺寸和结构基线
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

/**
 * 单个 Skill 的基线条目
 */
export interface SkillBaselineEntry {
    skill: string;
    skeletonBytes: number;
    unionBytes: number;
    lines: number;
    descriptionBytes: number;
    sectioned: boolean;
}

/**
 * 全部 Skill 的版本化基线
 */
export interface ParityBaseline {
    tag: string;
    capturedAt: string;
    totalSkills: number;
    totalCorpusBytes: number;
    skills: Record<string, SkillBaselineEntry>;
}

/**
 * 提取 frontmatter 中的 description
 * @param content Skill 正文
 * @returns description 正文
 */
function extractDescription(content: string): string {
    if (!content.startsWith("---\n")) {
        return "";
    }
    const end = content.indexOf("\n---", 4);
    if (end === -1) {
        return "";
    }
    const lines = content.slice(4, end).split("\n");
    const output: string[] = [];
    let inDescription = false;
    for (const line of lines) {
        if (/^description:\s*\|?\s*$/.test(line)) {
            inDescription = true;
            continue;
        }
        if (/^description:\s+/.test(line)) {
            output.push(line.replace(/^description:\s+/, ""));
            inDescription = true;
            continue;
        }
        if (inDescription) {
            if (/^\w[\w-]*:\s/.test(line)) {
                break;
            }
            output.push(line.trim());
        }
    }
    return output.join("\n").trim();
}

/**
 * 发现盘上的全部 Skill
 * @param root 仓库根目录
 * @returns Skill 名称
 */
export function discoverSkills(root: string): string[] {
    const dir = join(root, "skills");
    return readdirSync(dir, {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) => existsSync(join(dir, name, "SKILL.md")))
        .sort();
}

/**
 * 读取一个 Skill 的骨架和分段并集
 * @param root 仓库根目录
 * @param skill Skill 名称
 * @returns 比对正文和尺寸
 */
export function readSkillForParity(root: string, skill: string): {
    text: string;
    unionBytes: number;
    skeletonBytes: number;
    sectioned: boolean;
} {
    const skeleton = readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
    const skeletonBytes = Buffer.byteLength(skeleton, "utf8");
    const sectionsDir = join(root, "skills", skill, "sections");
    if (!existsSync(sectionsDir)) {
        return {text: skeleton, unionBytes: skeletonBytes, skeletonBytes, sectioned: false};
    }
    let text = skeleton;
    let unionBytes = skeletonBytes;
    for (const file of readdirSync(sectionsDir).sort()) {
        if (!file.endsWith(".md") || file.endsWith(".md.tmpl")) {
            continue;
        }
        const section = readFileSync(join(sectionsDir, file), "utf8");
        text += `\n${section}`;
        unionBytes += Buffer.byteLength(section, "utf8");
    }
    return {text, unionBytes, skeletonBytes, sectioned: true};
}

/**
 * 捕获当前 Skill 产物基线
 * @param root 仓库根目录
 * @param tag 基线版本标签
 * @returns 完整基线
 */
export function captureBaseline(root: string, tag: string): ParityBaseline {
    const skills: Record<string, SkillBaselineEntry> = {};
    let totalCorpusBytes = 0;
    for (const skill of discoverSkills(root)) {
        const {text, unionBytes, skeletonBytes, sectioned} = readSkillForParity(root, skill);
        const description = extractDescription(
            readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8"),
        );
        skills[skill] = {
            skill,
            skeletonBytes,
            unionBytes,
            lines: text.split("\n").length,
            descriptionBytes: Buffer.byteLength(description, "utf8"),
            sectioned,
        };
        totalCorpusBytes += unionBytes;
    }
    return {
        tag,
        capturedAt: new Date().toISOString(),
        totalSkills: Object.keys(skills).length,
        totalCorpusBytes,
        skills,
    };
}

/**
 * Skill 产物的尺寸和结构判据
 */
export interface ParityInvariant {
    skill: string;
    mustContain?: readonly string[];
    mustHaveHeadings?: readonly string[];
    maxSizeRatio?: number;
    minBytes?: number;
    maxSkeletonBytes?: number;
}

/**
 * 单个 Skill 的基线检查结果
 */
export interface ParityCheckResult {
    skill: string;
    failures: string[];
}

/**
 * 检查一个 Skill 的全部基线判据
 * @param root 仓库根目录
 * @param invariant Skill 判据
 * @param baseline 可选基线条目
 * @returns 检查结果
 */
export function checkSkillParity(
    root: string,
    invariant: ParityInvariant,
    baseline: SkillBaselineEntry | undefined,
): ParityCheckResult {
    const failures: string[] = [];
    let read: ReturnType<typeof readSkillForParity>;
    try {
        read = readSkillForParity(root, invariant.skill);
    } catch (error) {
        return {
            skill: invariant.skill,
            failures: [`Cannot read Skill product: ${(error as Error).message}`],
        };
    }

    if (
        invariant.maxSkeletonBytes !== undefined &&
        read.skeletonBytes > invariant.maxSkeletonBytes
    ) {
        failures.push(
            `Resident skeleton ${read.skeletonBytes} bytes exceeds ${invariant.maxSkeletonBytes}`,
        );
    }
    if (invariant.maxSizeRatio !== undefined) {
        if (!baseline) {
            failures.push("Baseline has no entry for this Skill");
        } else {
            const ratio = read.unionBytes / baseline.unionBytes;
            if (ratio > invariant.maxSizeRatio) {
                failures.push(
                    `Size ratio ${ratio.toFixed(3)} exceeds ${invariant.maxSizeRatio} ` +
                    `(${baseline.unionBytes} → ${read.unionBytes} bytes)`,
                );
            }
        }
    }
    if (invariant.minBytes !== undefined && read.unionBytes < invariant.minBytes) {
        failures.push(`Size ${read.unionBytes} bytes is below ${invariant.minBytes}`);
    }

    const lower = read.text.toLowerCase();
    for (const phrase of invariant.mustContain ?? []) {
        if (!lower.includes(phrase.toLowerCase())) {
            failures.push(`Required phrase is missing: "${phrase}"`);
        }
    }
    for (const heading of invariant.mustHaveHeadings ?? []) {
        if (!read.text.includes(heading)) {
            failures.push(`Required heading is missing: "${heading}"`);
        }
    }
    return {skill: invariant.skill, failures};
}
