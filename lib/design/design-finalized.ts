/**
 * @fileoverview 按界面和日期保存、读取与列出设计成品
 */

import {projectPlanRef, readPlanning, writePlanning} from "../artifacts/plan-artifact.ts";
import {lstatSync, mkdirSync, readFileSync, rmSync} from "node:fs";
import {basename, dirname, extname, isAbsolute, join, resolve} from "node:path";

import {designRow, designScope, listDesignArtifacts, saveDesign} from "./design-artifact.ts";
import {writeFileAtomic} from "../atomic-file.ts";
import {readImageMetadata} from "../image-metadata.ts";
import {projectStateDir} from "../db";

// 成品输入方式
const MODES = ["approved-mockup", "plan-driven", "freeform", "evolve"] as const;
// 实际页面使用的 Pretext 排版类型
const PRETEXT_TIERS = ["Simple layout", "Card/grid", "Chat/messaging", "Content-heavy", "Complex editorial"] as const;
// 各框架支持的实际文件扩展名
const EXTENSIONS = {vanilla: ["html"], react: ["tsx", "jsx"], svelte: ["svelte"], vue: ["vue"]} as const;
// 模型提交的语义字段
const INPUT_FIELDS = ["source_mockup", "source_plan", "mode", "pretext_tier", "framework", "iterations", "screen"] as const;
// 成品元数据的固定字段
const METADATA_FIELDS = ["source_mockup", "source_plan", "mode", "html_file", "pretext_tier", "framework", "iterations", "date", "screen", "branch"] as const;

// 用户确认的本次成品内容
interface FinalizedDesignInput {
    source_mockup: string | null;
    source_plan: string | null;
    mode: (typeof MODES)[number];
    pretext_tier: (typeof PRETEXT_TIERS)[number];
    framework: keyof typeof EXTENSIONS;
    iterations: number;
    screen: string;
}

// 与实际成品一起保存的十字段元数据
interface FinalizedDesignMetadata extends FinalizedDesignInput {
    html_file: string;
    date: string;
    branch: string;
}

// 列表中的成品目录、元数据和源码修改时间
interface ListedFinalizedDesign {
    designDir: string;
    metadata: FinalizedDesignMetadata;
    mtimeMs: number;
}

// 选中成品的元数据和全文
type FinalizedDesign = Omit<ListedFinalizedDesign, "mtimeMs"> & {content: string};

/**
 * 校验对象的固定字段
 * @param value 待校验对象
 * @param fields 必需字段
 */
function fieldsOf(value: unknown, fields: readonly string[]): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)
        || Object.keys(value).length !== fields.length
        || !fields.every((key) => Object.hasOwn(value, key))) {
        throw new Error(`finalized design requires exactly: ${fields.join(", ")}`);
    }
    return value as Record<string, unknown>;
}

/**
 * 读取准确文件的完整 UTF-8 内容
 * @param path 实际文件路径
 */
function readContent(path: string): string {
    if (!isAbsolute(path) || path !== resolve(path) || !lstatSync(path).isFile()) {
        throw new Error(`finalized design requires an exact regular file: ${path}`);
    }
    const content = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(readFileSync(path));
    if (!content.trim() || content.includes("\0")) {
        throw new Error(`finalized design content is empty or invalid: ${path}`);
    }
    return content;
}

/**
 * 校验本次成品的来源、格式和迭代次数
 * @param value 本次语义输入
 * @param slug 所属项目
 */
function parseInput(value: unknown, slug: string): FinalizedDesignInput {
    const input = fieldsOf(value, INPUT_FIELDS);
    if (!MODES.includes(input.mode as FinalizedDesignInput["mode"])
        || typeof input.framework !== "string" || !Object.hasOwn(EXTENSIONS, input.framework)
        || !PRETEXT_TIERS.includes(input.pretext_tier as (typeof PRETEXT_TIERS)[number])
        || typeof input.screen !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.screen)
        || !Number.isSafeInteger(input.iterations) || (input.iterations as number) < 0) {
        throw new Error("invalid finalized mode, framework, pretext_tier, screen, or iterations");
    }
    for (const key of ["source_mockup", "source_plan"] as const) {
        const source = input[key];
        if (source === null) {
            continue;
        }
        if (key === "source_plan" && typeof source === "string") {
            if (!projectPlanRef(source, slug)) {
                throw new Error("invalid finalized source_plan: expected a formal Plan in the current project");
            }
            continue;
        }
        if (typeof source !== "string" || !isAbsolute(source) || source !== resolve(source)) {
            throw new Error(`invalid finalized ${key}`);
        }
    }
    if ((input.mode === "approved-mockup" && input.source_mockup === null)
        || (input.mode === "plan-driven" && (input.source_mockup !== null || input.source_plan === null))
        || (input.mode === "freeform" && (input.source_mockup !== null || input.source_plan !== null))) {
        throw new Error("finalized sources do not match the selected mode");
    }
    return input as unknown as FinalizedDesignInput;
}

/**
 * 校验界面日期目录
 * @param designDir 成品所在目录
 */
function checkDirectory(designDir: string) {
    const scope = designScope(designDir);
    if (!lstatSync(designDir).isDirectory()) {
        throw new Error("finalized design requires an exact screen-date directory");
    }
    return scope;
}

/**
 * 为本次页面准备固定日期目录
 * @param stateRoot ParaX 状态根目录
 * @param slug 当前项目标识
 * @param screen 本次界面名称
 */
export function prepareFinalizedDesign(stateRoot: string, slug: string, screen: string): string {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(screen)) {
        throw new Error("design screen must use lowercase words separated by hyphens");
    }
    const date = new Date().toLocaleDateString("sv-SE").replaceAll("-", "");
    const designDir = join(projectStateDir(stateRoot, slug), "designs", `${screen}-${date}`);
    mkdirSync(designDir, {recursive: true});
    checkDirectory(designDir);
    return designDir;
}

/**
 * 校验成品的十字段元数据
 * @param designDir 成品所在目录
 * @param meta 库内记录
 */
function readMetadata(designDir: string, meta: unknown): FinalizedDesignMetadata {
    const value = fieldsOf(meta, METADATA_FIELDS);
    const input = parseInput(Object.fromEntries(INPUT_FIELDS.map((key) => [key, value[key]])), designScope(designDir).slug);
    if (typeof value.html_file !== "string" || dirname(value.html_file) !== designDir
        || !(EXTENSIONS[input.framework] as readonly string[]).some((extension) => basename(value.html_file as string) === `finalized.${extension}`)
        || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value.date)
        || !Number.isFinite(Date.parse(value.date))
        || typeof value.branch !== "string" || !value.branch.trim()
        || basename(designDir).slice(0, -9) !== input.screen) {
        throw new Error("invalid finalized output path, date, screen, or branch");
    }
    return value as unknown as FinalizedDesignMetadata;
}

/**
 * 严格读取准确成品及元数据
 * @param designDir 成品所在目录
 */
export function readFinalizedDesign(designDir: string): FinalizedDesign {
    const {root, slug, runKey} = checkDirectory(designDir);
    const row = readPlanning(root, slug, (db, project) => designRow(db, project, "finalized", runKey));
    const metadata = readMetadata(designDir, row && JSON.parse(row.meta_json));
    return {designDir, metadata, content: readContent(metadata.html_file)};
}

/**
 * 保存用户确认的成品并返回本次写入的内容
 * @param options 准确目录、语义输入、成品源文件和当前分支
 */
export function writeFinalizedDesign(options: {
    designDir: string;
    input: unknown;
    stagedPath: string;
    branch: string;
}): FinalizedDesign {
    const {root, slug, runKey} = checkDirectory(options.designDir);
    const input = parseInput(options.input, slug);
    if (input.source_mockup !== null && (!lstatSync(input.source_mockup).isFile() || readImageMetadata(input.source_mockup).mimeType !== "image/png")) {
        throw new Error("finalized source_mockup must be a PNG");
    }
    const extension = extname(options.stagedPath).slice(1);
    if (!(EXTENSIONS[input.framework] as readonly string[]).includes(extension)
        || !options.branch.trim() || basename(options.designDir).slice(0, -9) !== input.screen) {
        throw new Error("finalized extension, screen, or branch does not match the output");
    }
    const content = readContent(options.stagedPath);
    const htmlFile = join(options.designDir, `finalized.${extension}`);
    const metadata: FinalizedDesignMetadata = {
        source_mockup: input.source_mockup,
        source_plan: input.source_plan,
        mode: input.mode,
        html_file: htmlFile,
        pretext_tier: input.pretext_tier,
        framework: input.framework,
        iterations: input.iterations,
        date: new Date().toISOString(),
        screen: input.screen,
        branch: options.branch,
    };
    let replaced: string | undefined;
    let wrote = false;
    try {
        writePlanning(root, slug, (db, project, user) => {
            saveDesign(db, project, user, {
                kind: "finalized", runKey, screen: input.screen, branch: options.branch, meta: metadata,
                planKey: input.source_plan ? basename(input.source_plan) : undefined,
                project: projectStateDir(root, slug), images: input.source_mockup ? [input.source_mockup] : [],
            });
            const previous = lstatSync(htmlFile, {throwIfNoEntry: false})?.isFile() ? readFileSync(htmlFile, "utf8") : undefined;
            writeFileAtomic(htmlFile, content);
            wrote = true;
            replaced = previous;
        });
    } catch (error) {
        if (replaced !== undefined) {
            writeFileAtomic(htmlFile, replaced);
        } else if (wrote) {
            rmSync(htmlFile, {force: true});
        }
        throw error;
    }
    // 同一界面当天只保留当前格式的成品
    for (const ext of Object.values(EXTENSIONS).flat()) {
        if (ext !== extension) {
            try {
                rmSync(join(options.designDir, `finalized.${ext}`), {force: true});
            } catch (error) {
                console.warn(`Could not remove finalized.${ext}: ${(error as Error).message}`);
            }
        }
    }
    return {designDir: options.designDir, metadata, content};
}

/**
 * 列出当前项目所有带元数据的成品
 * @param stateRoot ParaX 状态根目录
 * @param slug 当前项目标识
 */
export function listFinalizedDesigns(stateRoot: string, slug: string): ListedFinalizedDesign[] {
    return listDesignArtifacts(stateRoot, slug, "finalized", (designDir, value) => {
        const metadata = readMetadata(designDir, value);
        return {row: {designDir, metadata}, file: metadata.html_file};
    });
}
