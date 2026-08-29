/**
 * @fileoverview 校验并保存设计运行的最终交付文件
 */

import {createHash, randomUUID} from "node:crypto";
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, extname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {
    listDesignRuns,
    readDesignSession,
    withDesignRunTransaction,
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
    outputSha256: string;
    outputBytes: number;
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
// 最终交付元数据的固定字段
const METADATA_FIELDS = [
    "version",
    "runId",
    "source",
    "outputPath",
    "outputType",
    "outputSha256",
    "outputBytes",
    "pretextVersion",
    "createdAt",
] as const;
// 最终交付来源的固定字段
const SOURCE_FIELDS = ["type", "value"] as const;
// 最终交付依赖清单的固定字段
const DEPENDENCY_FIELDS = ["version", "runId", "dependencies"] as const;
// 最终交付依赖对象的固定字段
const DEPENDENCY_VALUE_FIELDS = ["@chenglou/pretext"] as const;
// 最终交付原子写入临时文件的固定模式
const FINALIZED_TEMP_FILE = /^(?:finalized\.(?:html|tsx|svelte|vue|json)|dependencies\.json)\.\d+\.[0-9a-f-]{36}\.tmp$/;

// 尚未完成结构校验的最终交付 JSON
interface RawJsonArtifact {
    content: string;
    value: unknown;
}

/**
 * 序列化最终交付的规范 JSON 字节
 * @param value 待序列化的值
 * @returns 使用 LF 且仅含一个结尾换行的 JSON
 */
function serializeJson(value: unknown): string {
    return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * 读取最终交付 JSON 并校验基础字节
 * @param path JSON 文件路径
 * @param label 产物名称
 * @param optional 是否允许文件不存在
 * @returns 原始字节和解析值；可选文件不存在时返回空值
 */
function readJsonArtifact(
    path: string,
    label: string,
    optional = false,
): RawJsonArtifact | null {
    if (!existsSync(path)) {
        if (optional) {
            return null;
        }
        throw new Error(`${label} is missing in ${dirname(path)}`);
    }
    const file = lstatSync(path);
    if (file.isSymbolicLink() || !file.isFile()) {
        throw new Error(`${label} must be a regular file in ${dirname(path)}`);
    }
    const content = readFileSync(path, "utf8");
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error(`invalid ${label} canonical bytes in ${path}`);
    }
    try {
        return {content, value: JSON.parse(content) as unknown};
    } catch (error) {
        throw new Error(`cannot parse ${label} in ${path}: ${(error as Error).message}`);
    }
}

/**
 * 校验最终交付 JSON 的字段顺序和规范字节
 * @param artifact 原始 JSON 产物
 * @param value 规范化后的值
 * @param path JSON 文件路径
 * @param label 产物名称
 */
function requireCanonicalJson(
    artifact: RawJsonArtifact,
    value: unknown,
    path: string,
    label: string,
): void {
    if (artifact.content !== serializeJson(value)) {
        throw new Error(`invalid ${label} canonical structure in ${path}`);
    }
}

/**
 * 读取并校验最终交付正文的规范字节
 * @param path 正文文件路径
 * @param label 产物名称
 * @returns 已校验的正文缓冲区
 */
function readCanonicalOutput(path: string, label: string): Buffer {
    const file = lstatSync(path);
    if (file.isSymbolicLink() || !file.isFile()) {
        throw new Error(`${label} must be a regular file`);
    }
    const content = readFileSync(path);
    if (content.length < 1 || content.length > MAX_FINALIZED_BYTES) {
        throw new Error(`${label} size is invalid`);
    }
    const text = content.toString("utf8");
    if (
        !Buffer.from(text, "utf8").equals(content)
        || text.includes("\0")
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        throw new Error(`${label} must use canonical UTF-8 LF bytes and one final newline`);
    }
    return content;
}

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
function readDependencyManifest(
    runDir: string,
    runId: string,
    optional = false,
): FinalizedDependencyManifest | null {
    const path = join(runDir, "dependencies.json");
    const artifact = readJsonArtifact(path, "finalized dependencies", optional);
    if (artifact === null) {
        return null;
    }
    const value = artifact.value;
    if (
        !isRecord(value)
        || !exactKeys(value, DEPENDENCY_FIELDS)
        || value.version !== 1
        || value.runId !== runId
        || !isRecord(value.dependencies)
        || !exactKeys(value.dependencies, DEPENDENCY_VALUE_FIELDS)
        || value.dependencies["@chenglou/pretext"] !== FINALIZED_PRETEXT_VERSION
    ) {
        throw new Error(`invalid finalized dependencies for design run ${basename(runDir)}`);
    }
    const manifest: FinalizedDependencyManifest = {
        version: 1,
        runId,
        dependencies: {"@chenglou/pretext": FINALIZED_PRETEXT_VERSION},
    };
    requireCanonicalJson(artifact, manifest, path, "finalized dependencies");
    return manifest;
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
 * 读取最终交付文件的字节身份
 * @param path 最终交付文件路径
 * @returns 文件摘要和字节数
 */
function fileIdentity(path: string): {sha256: string; bytes: number} {
    const content = readFileSync(path);
    return {
        sha256: createHash("sha256").update(content).digest("hex"),
        bytes: content.length,
    };
}

/**
 * 判断运行目录是否含未提交或已提交的最终交付文件
 * @param runDir 设计运行目录
 * @returns 是否存在最终交付状态
 */
function hasFinalizedState(runDir: string): boolean {
    return readdirSync(runDir).some((name) => (
        name === "finalized.json"
        || name === "dependencies.json"
        || Object.values(EXTENSIONS).some((extension) => name === `finalized${extension}`)
        || FINALIZED_TEMP_FILE.test(name)
    ));
}

/**
 * 清理相同运行中断后留下的最终交付临时文件
 * @param runDir 设计运行目录
 */
function cleanupFinalizedTemps(runDir: string): void {
    for (const name of readdirSync(runDir)) {
        if (!FINALIZED_TEMP_FILE.test(name)) {
            continue;
        }
        const path = join(runDir, name);
        const file = lstatSync(path);
        if (file.isSymbolicLink() || !file.isFile()) {
            throw new Error(`invalid finalized temporary file ${path}`);
        }
        rmSync(path, {force: true});
    }
}

/**
 * 拒绝与当前交付类型冲突的正式输出文件
 * @param runDir 设计运行目录
 * @param outputPath 当前交付输出路径
 */
function rejectOtherFinalizedOutputs(runDir: string, outputPath: string): void {
    for (const extension of Object.values(EXTENSIONS)) {
        const candidate = join(runDir, `finalized${extension}`);
        if (candidate !== outputPath && existsSync(candidate)) {
            throw new Error(`finalized design output conflict: unexpected ${basename(candidate)}`);
        }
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
        || !exactKeys(value, METADATA_FIELDS)
        || value.version !== 1
        || typeof value.runId !== "string"
        || !isRecord(value.source)
        || !exactKeys(value.source, SOURCE_FIELDS)
        || typeof value.source.type !== "string"
        || typeof value.source.value !== "string"
        || !FINALIZED_OUTPUT_TYPES.includes(value.outputType as FinalizedOutputType)
        || typeof value.outputSha256 !== "string"
        || !/^[a-f0-9]{64}$/.test(value.outputSha256)
        || !Number.isInteger(value.outputBytes)
        || (value.outputBytes as number) < 1
        || (value.outputBytes as number) > MAX_FINALIZED_BYTES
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
    ) {
        return null;
    }
    for (const extension of Object.values(EXTENSIONS)) {
        const candidate = join(runDir, `finalized${extension}`);
        if (candidate !== expectedPath && existsSync(candidate)) {
            return null;
        }
    }
    let identity: {sha256: string; bytes: number};
    try {
        const output = lstatSync(expectedPath);
        if (
            output.isSymbolicLink()
            || !output.isFile()
            || !inside(realpathSync(runDir), realpathSync(expectedPath))
        ) {
            return null;
        }
        const content = readCanonicalOutput(expectedPath, "finalized output");
        identity = {
            sha256: createHash("sha256").update(content).digest("hex"),
            bytes: content.length,
        };
    } catch (error) {
        if ((error as Error).message.includes("canonical")) {
            throw error;
        }
        return null;
    }
    if (identity.sha256 !== value.outputSha256 || identity.bytes !== value.outputBytes) {
        return null;
    }
    const session = readDesignSession(runDir);
    const source = value.source as unknown as DesignInputDescriptor;
    if (
        value.runId !== session.runId
        || !sameInput(source, session.input)
        || value.createdAt < session.createdAt
    ) {
        return null;
    }
    if (type === "html" && existsSync(join(runDir, "dependencies.json"))) {
        return null;
    }
    if (type !== "html") {
        readDependencyManifest(runDir, session.runId);
    }
    return {
        version: 1,
        runId: value.runId,
        source: {type: source.type, value: source.value},
        outputPath: expectedPath,
        outputType: type,
        outputSha256: identity.sha256,
        outputBytes: identity.bytes,
        pretextVersion: value.pretextVersion,
        createdAt: value.createdAt,
    };
}

/**
 * 保存设计运行的最终交付文件和元数据
 * @param options 运行目录来源文件类型和版本信息
 * @returns 写入后的最终交付元数据
 */
function writeFinalizedDesignUnlocked(options: {
    runDir: string;
    source: DesignInputDescriptor;
    stagedPath: string;
    outputType: FinalizedOutputType;
    pretextVersion: string;
    now?: Date;
}): FinalizedDesignMetadata {
    const session = readDesignSession(options.runDir);
    if (
        !isRecord(options.source)
        || !exactKeys(options.source, ["type", "value"])
        || !sameInput(options.source, session.input)
    ) {
        throw new Error("finalized source does not match the design run input");
    }
    if (!FINALIZED_OUTPUT_TYPES.includes(options.outputType)) {
        throw new Error("invalid finalized output type");
    }
    if (options.pretextVersion !== FINALIZED_PRETEXT_VERSION) {
        throw new Error(`finalized output requires Pretext ${FINALIZED_PRETEXT_VERSION}`);
    }
    if (!existsSync(options.stagedPath)) {
        throw new Error("staged finalized output is missing");
    }
    const stagedFile = lstatSync(options.stagedPath);
    if (stagedFile.isSymbolicLink() || !stagedFile.isFile()) {
        throw new Error("staged finalized output must be a regular file");
    }
    if (extname(options.stagedPath).toLowerCase() !== EXTENSIONS[options.outputType]) {
        throw new Error("staged finalized extension does not match the output type");
    }
    readCanonicalOutput(options.stagedPath, "staged finalized output");
    const createdAt = (options.now ?? new Date()).toISOString();
    if (createdAt < session.createdAt) {
        throw new Error("finalized output cannot predate the design run");
    }

    const outputPath = join(options.runDir, `finalized${EXTENSIONS[options.outputType]}`);
    const metadataPath = join(options.runDir, "finalized.json");
    cleanupFinalizedTemps(options.runDir);
    rejectOtherFinalizedOutputs(options.runDir, outputPath);
    const dependencyPath = join(options.runDir, "dependencies.json");
    if (options.outputType === "html" && existsSync(dependencyPath)) {
        throw new Error("finalized design dependency conflict");
    }
    if (options.outputType !== "html" && existsSync(dependencyPath)) {
        readDependencyManifest(options.runDir, session.runId);
    }
    if (existsSync(metadataPath)) {
        let existing: FinalizedDesignMetadata;
        try {
            existing = readFinalizedDesignUnlocked(options.runDir);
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
        const output = lstatSync(outputPath);
        if (
            output.isSymbolicLink()
            || !output.isFile()
            || !sameFileBytes(options.stagedPath, outputPath)
        ) {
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
        if (existsSync(dependencyPath)) {
            readDependencyManifest(options.runDir, session.runId);
        } else {
            writeFileAtomic(dependencyPath, serializeJson(dependencies));
        }
    }
    const identity = fileIdentity(outputPath);
    const metadata: FinalizedDesignMetadata = {
        version: 1,
        runId: session.runId,
        source: {...session.input},
        outputPath,
        outputType: options.outputType,
        outputSha256: identity.sha256,
        outputBytes: identity.bytes,
        pretextVersion: options.pretextVersion,
        createdAt,
    };
    writeFileAtomic(metadataPath, serializeJson(metadata));
    return readFinalizedDesignUnlocked(options.runDir);
}

/**
 * 保存设计运行的最终交付文件和元数据
 * @param options 运行目录来源文件类型和版本信息
 * @returns 严格读回的最终交付元数据
 */
export function writeFinalizedDesign(options: {
    runDir: string;
    source: DesignInputDescriptor;
    stagedPath: string;
    outputType: FinalizedOutputType;
    pretextVersion: string;
    now?: Date;
}): FinalizedDesignMetadata {
    return withDesignRunTransaction(
        options.runDir,
        "finalized design write",
        () => writeFinalizedDesignUnlocked(options),
    );
}

/**
 * 读取并校验设计运行的最终交付元数据
 * @param runDir 设计运行目录
 * @returns 最终交付元数据
 */
function readFinalizedDesignUnlocked(runDir: string): FinalizedDesignMetadata {
    const temp = readdirSync(runDir).find((name) => FINALIZED_TEMP_FILE.test(name));
    if (temp) {
        throw new Error(`interrupted finalized design transaction in ${runDir}: ${temp}`);
    }
    const path = join(runDir, "finalized.json");
    const artifact = readJsonArtifact(path, "finalized design");
    const metadata = parseMetadata(artifact!.value, runDir);
    if (!metadata) {
        throw new Error(`invalid finalized output or dependencies for design run ${basename(runDir)}`);
    }
    requireCanonicalJson(artifact!, metadata, path, "finalized design");
    return metadata;
}

/**
 * 读取并校验设计运行的最终交付元数据
 * @param runDir 设计运行目录
 * @returns 最终交付元数据
 */
export function readFinalizedDesign(runDir: string): FinalizedDesignMetadata {
    return withDesignRunTransaction(
        runDir,
        "finalized design read",
        () => readFinalizedDesignUnlocked(runDir),
    );
}

/**
 * 读取最终交付声明的依赖
 * @param runDir 设计运行目录
 * @returns 最终交付依赖
 */
export function readFinalizedDependencies(runDir: string): FinalizedDependencies {
    return withDesignRunTransaction(
        runDir,
        "finalized dependencies read",
        () => {
            const metadata = readFinalizedDesignUnlocked(runDir);
            if (metadata.outputType === "html") {
                return {};
            }
            const manifest = readDependencyManifest(runDir, metadata.runId);
            return {...manifest!.dependencies};
        },
    );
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
        const metadata = withDesignRunTransaction(
            run.runDir,
            "finalized design family read",
            () => {
                if (!existsSync(join(run.runDir, "finalized.json"))) {
                    if (hasFinalizedState(run.runDir)) {
                        throw new Error(`incomplete finalized design in ${run.runDir}`);
                    }
                    return null;
                }
                return readFinalizedDesignUnlocked(run.runDir);
            },
        );
        if (metadata !== null) {
            found.push({...run, metadata});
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
