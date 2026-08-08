/**
 * @fileoverview 散文黄金基线:给每个技能的产物拍一张尺寸/结构快照,存成带版本的
 * JSON,以后每次构建都对着它比。
 *
 * 移植自参考实现 test/helpers/capture-parity-baseline.ts + parity-harness.ts。
 *
 * ## 为什么需要
 *
 * parax 19 个技能、13308 行散文,此前**没有任何守卫盯着它被改坏** —— 这个文件
 * 就是补上的那一个,别照着这句话再去补一遍。
 * 其余的门各管一段:skill-check 管"产物与模板同步",carve 守卫管"分段顺序",
 * resolver 矩阵管"占位符都有消费者" —— 没有一个能发现
 * "某次压缩把一段承重的散文删没了"或"某次加料让骨架胖了一倍",所以才有这一份。
 *
 * ## 四个轴(照抄参考实现 ParityInvariant 的四类判据)
 *
 * - `mustContain` —— 必须还在的关键短语(大小写不敏感)。防"压缩时把承重散文剥掉"。
 * - `mustHaveHeadings` —— 必须还在的 H2 标题。防结构被拆散。
 * - `maxSizeRatio` —— 相对基线的体积上限。防散文无节制膨胀。
 * - `minBytes` —— 体积下限。防被删空 —— 参考实现注释管这叫 "over-stripping cliffs"。
 *
 * ## 分段技能特殊在哪
 *
 * 分段技能量的是**并集**(骨架 + 全部 sections/*.md),不是骨架本身:
 * - 短语搬进分段仍然算"还在" —— 那正是分段化要干的事(内容搬走,不是删掉)
 * - 体积上下限对并集,因为"总行为不许缩水"
 * - 另有 `maxSkeletonBytes` 单独盯**常驻加载**的骨架真的瘦了
 *
 * 参考实现在这里记了一条外部意见(Codex #12):没有 maxSkeletonBytes 的话,
 * 为了让 65KB 骨架过关而调低 minBytes,会把体积下限整个变成摆设。照抄这条设计。
 *
 * ## 基线怎么更新
 *
 * 散文合理增长时**主动 rebase**:重新捕获、换版本号、在 CHANGELOG 里写清为什么涨。
 * 参考实现基线换过三次(v1.44.1 → v1.53.0.0 → v1.57.7.0),每次都注明原因,
 * 旧基线留在 fixtures 里做审计轨迹。禁止的是"调高上限让它过"而不写理由。
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

export interface SkillBaselineEntry {
    skill: string;
    /** 骨架 SKILL.md 的字节数。 */
    skeletonBytes: number;
    /** 分段技能:骨架 + 全部分段;非分段技能等于 skeletonBytes。 */
    unionBytes: number;
    lines: number;
    /** frontmatter description 的字节数 —— 它进技能目录,是常驻成本。 */
    descriptionBytes: number;
    sectioned: boolean;
}

export interface ParityBaseline {
    tag: string;
    capturedAt: string;
    totalSkills: number;
    totalCorpusBytes: number;
    skills: Record<string, SkillBaselineEntry>;
}

/** frontmatter 里的 description。没有就空串。 */
function extractDescription(content: string): string {
    if (!content.startsWith("---\n")) { return ""; }
    const end = content.indexOf("\n---", 4);
    if (end === -1) { return ""; }
    const lines = content.slice(4, end).split("\n");
    const out: string[] = [];
    let inDesc = false;
    for (const line of lines) {
        if (/^description:\s*\|?\s*$/.test(line)) { inDesc = true; continue; }
        if (/^description:\s+/.test(line)) { out.push(line.replace(/^description:\s+/, "")); inDesc = true; continue; }
        if (inDesc) {
            if (/^\w[\w-]*:\s/.test(line)) { break; }
            out.push(line.trim());
        }
    }
    return out.join("\n").trim();
}

/** 盘上全部技能目录名。 */
export function discoverSkills(root: string): string[] {
    const dir = join(root, "skills");
    return readdirSync(dir, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .filter((name) => existsSync(join(dir, name, "SKILL.md")))
        .sort();
}

/**
 * 读一个技能的比对文本与尺寸。
 *
 * 分段技能并上全部 `sections/*.md`(按文件名排序,保证可重现):搬进分段的短语
 * 仍然算数,并集尺寸代表"总行为";骨架尺寸单独返回,好断言常驻部分真的瘦了。
 */
export function readSkillForParity(root: string, skill: string): {
    text: string; unionBytes: number; skeletonBytes: number; sectioned: boolean;
} {
    const skeleton = readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
    const skeletonBytes = Buffer.byteLength(skeleton, "utf8");
    const sectionsDir = join(root, "skills", skill, "sections");
    if (!existsSync(sectionsDir)) {
        return {text: skeleton, unionBytes: skeletonBytes, skeletonBytes, sectioned: false};
    }
    let text = skeleton;
    let unionBytes = skeletonBytes;
    for (const f of readdirSync(sectionsDir).sort()) {
        if (!f.endsWith(".md") || f.endsWith(".md.tmpl")) { continue; }
        const sec = readFileSync(join(sectionsDir, f), "utf8");
        text += `\n${sec}`;
        unionBytes += Buffer.byteLength(sec, "utf8");
    }
    return {text, unionBytes, skeletonBytes, sectioned: true};
}

/** 给当前盘面拍一张快照。 */
export function captureBaseline(root: string, tag: string): ParityBaseline {
    const skills: Record<string, SkillBaselineEntry> = {};
    let totalCorpusBytes = 0;
    for (const skill of discoverSkills(root)) {
        const {text, unionBytes, skeletonBytes, sectioned} = readSkillForParity(root, skill);
        const desc = extractDescription(readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8"));
        skills[skill] = {
            skill,
            skeletonBytes,
            unionBytes,
            lines: text.split("\n").length,
            descriptionBytes: Buffer.byteLength(desc, "utf8"),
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

export interface ParityInvariant {
    skill: string;
    /** 必须还在的关键短语(大小写不敏感)。 */
    mustContain?: readonly string[];
    /** 必须还在的 H2 标题(大小写敏感,标题就该逐字稳定)。 */
    mustHaveHeadings?: readonly string[];
    /** 体积相对基线的上限比。1.0 = 一个字节都不许涨。 */
    maxSizeRatio?: number;
    /** 体积下限,防被删空。 */
    minBytes?: number;
    /** 分段技能专属:常驻加载的骨架字节上限。 */
    maxSkeletonBytes?: number;
}

export interface ParityCheckResult {
    skill: string;
    failures: string[];
}

/** 对一个技能跑全部四轴判据。 */
export function checkSkillParity(
    root: string,
    inv: ParityInvariant,
    baseline: SkillBaselineEntry | undefined,
): ParityCheckResult {
    const failures: string[] = [];
    let read: ReturnType<typeof readSkillForParity>;
    try {
        read = readSkillForParity(root, inv.skill);
    } catch (err) {
        return {skill: inv.skill, failures: [`读不到技能产物: ${(err as Error).message}`]};
    }

    if (inv.maxSkeletonBytes !== undefined && read.skeletonBytes > inv.maxSkeletonBytes) {
        failures.push(
            `常驻骨架 ${read.skeletonBytes} 字节 > 上限 ${inv.maxSkeletonBytes} —— ` +
            `分段化的收益就是骨架不再常驻这么多,涨回去等于白拆`,
        );
    }
    if (inv.maxSizeRatio !== undefined) {
        if (!baseline) {
            failures.push(`基线里没有这个技能,无法比体积 —— 新技能要先重新捕获基线`);
        } else {
            const ratio = read.unionBytes / baseline.unionBytes;
            if (ratio > inv.maxSizeRatio) {
                failures.push(
                    `体积涨到基线的 ${ratio.toFixed(3)} 倍 > 上限 ${inv.maxSizeRatio} ` +
                    `(${baseline.unionBytes} → ${read.unionBytes} 字节)`,
                );
            }
        }
    }
    if (inv.minBytes !== undefined && read.unionBytes < inv.minBytes) {
        failures.push(`体积 ${read.unionBytes} 字节 < 下限 ${inv.minBytes} —— 像是被删空了`);
    }

    const lower = read.text.toLowerCase();
    for (const phrase of inv.mustContain ?? []) {
        if (!lower.includes(phrase.toLowerCase())) {
            failures.push(`承重短语不见了: "${phrase}"`);
        }
    }
    for (const heading of inv.mustHaveHeadings ?? []) {
        if (!read.text.includes(heading)) {
            failures.push(`必需标题不见了: "${heading}"`);
        }
    }
    return {skill: inv.skill, failures};
}
