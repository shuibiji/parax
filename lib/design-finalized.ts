/**
 * @fileoverview 校验并保存设计运行的最终交付文件
 */

import {randomUUID} from "node:crypto";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, extname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {
    listDesignRuns,
    readDesignSession,
    type DesignInputDescriptor,
    type ListedDesignRun,
} from "./design-artifact.ts";
import {writeFileAtomic} from "./file-transaction.ts";
import {PRETEXT_VERSION} from "./pretext-contract.ts";

// 最终交付支持的文件类型
export const FINALIZED_OUTPUT_TYPES = ["html", "tsx", "svelte", "vue"] as const;
// 最终交付文件类型
export type FinalizedOutputType = (typeof FINALIZED_OUTPUT_TYPES)[number];
// 最终交付要求的 Pretext 版本
export const FINALIZED_PRETEXT_VERSION = PRETEXT_VERSION;

/**
 * 最终设计交付元数据
 */
export interface FinalizedDesignMetadata {
    version: 1;
    runId: string;
    source: DesignInputDescriptor;
    outputPath: string;
    outputType: FinalizedOutputType;
    pretextVersion: string;
    createdAt: string;
}

// 最终交付声明的运行时依赖
export type FinalizedDependencies = Partial<Record<"@chenglou/pretext", string>>;

/**
 * 最终交付依赖清单
 */
interface FinalizedDependencyManifest {
    version: 1;
    runId: string;
    dependencies: {"@chenglou/pretext": string};
}

/**
 * 可列出的最终设计交付
 */
export interface ListedFinalizedDesign extends ListedDesignRun {
    metadata: FinalizedDesignMetadata;
}

// 各交付类型对应的文件扩展名
const EXTENSIONS: Record<FinalizedOutputType, string> = {
    html: ".html",
    tsx: ".tsx",
    svelte: ".svelte",
    vue: ".vue",
};
// 最终交付文件的大小上限
const MAX_FINALIZED_BYTES = 20 * 1024 * 1024;

/**
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 检查对象是否只包含指定字段
 * @param value 待检查对象
 * @param keys 允许的字段名
 * @returns 字段集合是否完全一致
 */
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    return actual.length === expected.length && expected.every((key, index) => actual[index] === key);
}

/**
 * 读取并校验最终交付依赖清单
 * @param runDir 设计运行目录
 * @param runId 设计运行编号
 * @returns 有效依赖清单或空值
 */
function readDependencyManifest(runDir: string, runId: string): FinalizedDependencyManifest | null {
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(join(runDir, "dependencies.json"), "utf8"));
    } catch {
        return null;
    }
    if (
        !isRecord(value)
        || !exactKeys(value, ["version", "runId", "dependencies"])
        || value.version !== 1
        || value.runId !== runId
        || !isRecord(value.dependencies)
        || !exactKeys(value.dependencies, ["@chenglou/pretext"])
        || value.dependencies["@chenglou/pretext"] !== FINALIZED_PRETEXT_VERSION
    ) {
        return null;
    }
    return value as unknown as FinalizedDependencyManifest;
}

/**
 * 检查值是否为规范的 ISO 日期
 * @param value 待检查值
 * @returns 是否为规范日期字符串
 */
function validDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 比较两个设计输入是否一致
 * @param left 左侧输入
 * @param right 右侧输入
 * @returns 输入是否一致
 */
function sameInput(left: DesignInputDescriptor, right: DesignInputDescriptor): boolean {
    return left.type === right.type && left.value === right.value;
}

/**
 * 检查子路径是否位于父目录内
 * @param parent 父目录
 * @param child 子路径
 * @returns 子路径是否位于父目录内
 */
function inside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * 原子复制最终交付文件
 * @param source 源文件路径
 * @param target 目标文件路径
 */
function copyFileAtomic(source: string, target: string): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true});
        copyFileSync(source, temp);
        renameSync(temp, target);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

/**
 * 比较两个普通文件的完整字节
 * @param left 左侧文件路径
 * @param right 右侧文件路径
 * @returns 文件内容是否一致
 */
function sameFileBytes(left: string, right: string): boolean {
    try {
        return statSync(left).isFile()
            && statSync(right).isFile()
            && statSync(left).size === statSync(right).size
            && readFileSync(left).equals(readFileSync(right));
    } catch {
        return false;
    }
}

/**
 * 校验最终设计交付元数据
 * @param value 待检查值
 * @param runDir 设计运行目录
 * @returns 有效元数据或空值
 */
function parseMetadata(value: unknown, runDir: string): FinalizedDesignMetadata | null {
    if (
        !isRecord(value)
        || !exactKeys(value, ["version", "runId", "source", "outputPath", "outputType", "pretextVersion", "createdAt"])
        || value.version !== 1
        || typeof value.runId !== "string"
        || !isRecord(value.source)
        || typeof value.source.type !== "string"
        || typeof value.source.value !== "string"
        || !FINALIZED_OUTPUT_TYPES.includes(value.outputType as FinalizedOutputType)
        || value.pretextVersion !== FINALIZED_PRETEXT_VERSION
        || typeof value.outputPath !== "string"
        || !validDate(value.createdAt)
    ) {
        return null;
    }
    const type = value.outputType as FinalizedOutputType;
    const expectedPath = join(runDir, `finalized${EXTENSIONS[type]}`);
    if (
        resolve(value.outputPath) !== resolve(expectedPath)
        || !existsSync(expectedPath)
        || !statSync(expectedPath).isFile()
    ) {
        return null;
    }
    try {
        if (!inside(realpathSync(runDir), realpathSync(expectedPath))) {
            return null;
        }
    } catch {
        return null;
    }
    const session = readDesignSession(runDir);
    const source = value.source as unknown as DesignInputDescriptor;
    if (value.runId !== session.runId || !sameInput(source, session.input)) {
        return null;
    }
    if (type !== "html" && !readDependencyManifest(runDir, session.runId)) {
        return null;
    }
    return {
        version: 1,
        runId: value.runId,
        source,
        outputPath: expectedPath,
        outputType: type,
        pretextVersion: value.pretextVersion,
        createdAt: value.createdAt,
    };
}

/**
 * 保存设计运行的最终交付文件和元数据
 * @param options 运行目录来源文件类型和版本信息
 * @returns 写入后的最终交付元数据
 */
export function writeFinalizedDesign(options: {
    runDir: string;
    source: DesignInputDescriptor;
    stagedPath: string;
    outputType: FinalizedOutputType;
    pretextVersion: string;
    now?: Date;
}): FinalizedDesignMetadata {
    const session = readDesignSession(options.runDir);
    if (!sameInput(options.source, session.input)) {
        throw new Error("finalized source does not match the design run input");
    }
    if (!FINALIZED_OUTPUT_TYPES.includes(options.outputType)) {
        throw new Error("invalid finalized output type");
    }
    if (options.pretextVersion !== FINALIZED_PRETEXT_VERSION) {
        throw new Error(`finalized output requires Pretext ${FINALIZED_PRETEXT_VERSION}`);
    }
    if (!existsSync(options.stagedPath) || !statSync(options.stagedPath).isFile()) {
        throw new Error("staged finalized output is missing");
    }
    if (extname(options.stagedPath).toLowerCase() !== EXTENSIONS[options.outputType]) {
        throw new Error("staged finalized extension does not match the output type");
    }
    if (statSync(options.stagedPath).size > MAX_FINALIZED_BYTES) {
        throw new Error("staged finalized output is too large");
    }

    const outputPath = join(options.runDir, `finalized${EXTENSIONS[options.outputType]}`);
    const metadataPath = join(options.runDir, "finalized.json");
    if (existsSync(metadataPath)) {
        let existing: FinalizedDesignMetadata;
        try {
            existing = readFinalizedDesign(options.runDir);
        } catch (error) {
            throw new Error(`finalized design identity conflict: ${(error as Error).message}`);
        }
        if (
            existing.runId !== session.runId
            || !sameInput(existing.source, session.input)
            || existing.outputType !== options.outputType
            || existing.pretextVersion !== options.pretextVersion
            || !sameFileBytes(options.stagedPath, existing.outputPath)
        ) {
            throw new Error("finalized design identity conflict");
        }
        return existing;
    }

    if (existsSync(outputPath)) {
        if (!sameFileBytes(options.stagedPath, outputPath)) {
            throw new Error("finalized design output conflict");
        }
    } else {
        copyFileAtomic(options.stagedPath, outputPath);
    }
    if (options.outputType !== "html") {
        const dependencies: FinalizedDependencyManifest = {
            version: 1,
            runId: session.runId,
            dependencies: {"@chenglou/pretext": FINALIZED_PRETEXT_VERSION},
        };
        const dependencyPath = join(options.runDir, "dependencies.json");
        if (existsSync(dependencyPath)) {
            if (!readDependencyManifest(options.runDir, session.runId)) {
                throw new Error("finalized design dependency conflict");
            }
        } else {
            writeFileAtomic(dependencyPath, `${JSON.stringify(dependencies, null, 2)}\n`);
        }
    }
    const metadata: FinalizedDesignMetadata = {
        version: 1,
        runId: session.runId,
        source: {...session.input},
        outputPath,
        outputType: options.outputType,
        pretextVersion: options.pretextVersion,
        createdAt: (options.now ?? new Date()).toISOString(),
    };
    writeFileAtomic(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
    return metadata;
}

/**
 * 读取并校验设计运行的最终交付元数据
 * @param runDir 设计运行目录
 * @returns 最终交付元数据
 */
export function readFinalizedDesign(runDir: string): FinalizedDesignMetadata {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, "finalized.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read finalized design in ${runDir}: ${(error as Error).message}`);
    }
    const metadata = parseMetadata(parsed, runDir);
    if (!metadata) {
        throw new Error(`invalid finalized output or dependencies for design run ${basename(runDir)}`);
    }
    return metadata;
}

/**
 * 读取最终交付声明的依赖
 * @param runDir 设计运行目录
 * @returns 最终交付依赖
 */
export function readFinalizedDependencies(runDir: string): FinalizedDependencies {
    const metadata = readFinalizedDesign(runDir);
    if (metadata.outputType === "html") {
        return {};
    }
    const manifest = readDependencyManifest(runDir, metadata.runId);
    if (!manifest) {
        throw new Error(`invalid finalized dependencies for design run ${basename(runDir)}`);
    }
    return {...manifest.dependencies};
}

/**
 * 列出项目中有效的最终设计交付
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @returns 最终设计交付列表
 */
export function listFinalizedDesigns(stateRoot: string, slug: string): ListedFinalizedDesign[] {
    const found: ListedFinalizedDesign[] = [];
    for (const run of listDesignRuns(stateRoot, slug)) {
        try {
            found.push({...run, metadata: readFinalizedDesign(run.runDir)});
        } catch {
            // 无效运行不进入最终交付列表
        }
    }
    return found;
}

/**
 * 按运行编号查找最终设计交付
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param runId 设计运行编号
 * @returns 唯一匹配的最终交付或空值
 */
export function resolveFinalizedDesign(
    stateRoot: string,
    slug: string,
    runId: string,
): ListedFinalizedDesign | null {
    const matches = listFinalizedDesigns(stateRoot, slug)
        .filter((item) => item.metadata.runId === runId);
    if (matches.length > 1) {
        throw new Error(`finalized design run ID is ambiguous: ${runId}`);
    }
    return matches[0] ?? null;
}

/**
 * 列出绑定指定计划的最终设计交付
 * @param stateRoot ParaX 状态根目录
 * @param slug 项目标识
 * @param plan 计划文件名
 * @returns 绑定计划的最终交付列表
 */
export function listFinalizedForPlan(
    stateRoot: string,
    slug: string,
    plan: string,
): ListedFinalizedDesign[] {
    if (basename(plan) !== plan || !plan.trim()) {
        throw new Error("selected Plan must be a basename");
    }
    return listFinalizedDesigns(stateRoot, slug).filter((item) => item.session.plan === plan);
}
