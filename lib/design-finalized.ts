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

export const FINALIZED_OUTPUT_TYPES = ["html", "tsx", "svelte", "vue"] as const;
export type FinalizedOutputType = (typeof FINALIZED_OUTPUT_TYPES)[number];
export const FINALIZED_PRETEXT_VERSION = PRETEXT_VERSION;

export interface FinalizedDesignMetadata {
    version: 1;
    runId: string;
    source: DesignInputDescriptor;
    outputPath: string;
    outputType: FinalizedOutputType;
    pretextVersion: string;
    createdAt: string;
}

export type FinalizedDependencies = Partial<Record<"@chenglou/pretext", string>>;

interface FinalizedDependencyManifest {
    version: 1;
    runId: string;
    dependencies: {"@chenglou/pretext": string};
}

export interface ListedFinalizedDesign extends ListedDesignRun {
    metadata: FinalizedDesignMetadata;
}

const EXTENSIONS: Record<FinalizedOutputType, string> = {
    html: ".html",
    tsx: ".tsx",
    svelte: ".svelte",
    vue: ".vue",
};
const MAX_FINALIZED_BYTES = 20 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    return actual.length === expected.length && expected.every((key, index) => actual[index] === key);
}

function readDependencyManifest(runDir: string, runId: string): FinalizedDependencyManifest | null {
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(join(runDir, "dependencies.json"), "utf8"));
    } catch {
        return null;
    }
    if (!isRecord(value) || !exactKeys(value, ["version", "runId", "dependencies"])
        || value.version !== 1 || value.runId !== runId || !isRecord(value.dependencies)
        || !exactKeys(value.dependencies, ["@chenglou/pretext"])
        || value.dependencies["@chenglou/pretext"] !== FINALIZED_PRETEXT_VERSION) {
        return null;
    }
    return value as unknown as FinalizedDependencyManifest;
}

function validDate(value: unknown): value is string {
    if (typeof value !== "string") {return false;}
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

function sameInput(left: DesignInputDescriptor, right: DesignInputDescriptor): boolean {
    return left.type === right.type && left.value === right.value;
}

function inside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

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

function parseMetadata(value: unknown, runDir: string): FinalizedDesignMetadata | null {
    if (!isRecord(value)
        || !exactKeys(value, ["version", "runId", "source", "outputPath", "outputType", "pretextVersion", "createdAt"])
        || value.version !== 1
        || typeof value.runId !== "string"
        || !isRecord(value.source)
        || typeof value.source.type !== "string"
        || typeof value.source.value !== "string"
        || !FINALIZED_OUTPUT_TYPES.includes(value.outputType as FinalizedOutputType)
        || value.pretextVersion !== FINALIZED_PRETEXT_VERSION
        || typeof value.outputPath !== "string"
        || !validDate(value.createdAt)) {
        return null;
    }
    const type = value.outputType as FinalizedOutputType;
    const expectedPath = join(runDir, `finalized${EXTENSIONS[type]}`);
    if (resolve(value.outputPath) !== resolve(expectedPath) || !existsSync(expectedPath) || !statSync(expectedPath).isFile()) {
        return null;
    }
    try {
        if (!inside(realpathSync(runDir), realpathSync(expectedPath))) {return null;}
    } catch {
        return null;
    }
    const session = readDesignSession(runDir);
    const source = value.source as unknown as DesignInputDescriptor;
    if (value.runId !== session.runId || !sameInput(source, session.input)) {return null;}
    if (type !== "html" && !readDependencyManifest(runDir, session.runId)) {return null;}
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

export function writeFinalizedDesign(options: {
    runDir: string;
    source: DesignInputDescriptor;
    stagedPath: string;
    outputType: FinalizedOutputType;
    pretextVersion: string;
    now?: Date;
}): FinalizedDesignMetadata {
    const session = readDesignSession(options.runDir);
    if (!sameInput(options.source, session.input)) {throw new Error("finalized source does not match the design run input");}
    if (!FINALIZED_OUTPUT_TYPES.includes(options.outputType)) {throw new Error("invalid finalized output type");}
    if (options.pretextVersion !== FINALIZED_PRETEXT_VERSION) {
        throw new Error(`finalized output requires Pretext ${FINALIZED_PRETEXT_VERSION}`);
    }
    if (!existsSync(options.stagedPath) || !statSync(options.stagedPath).isFile()) {
        throw new Error("staged finalized output is missing");
    }
    if (extname(options.stagedPath).toLowerCase() !== EXTENSIONS[options.outputType]) {
        throw new Error("staged finalized extension does not match the output type");
    }
    if (statSync(options.stagedPath).size > MAX_FINALIZED_BYTES) {throw new Error("staged finalized output is too large");}

    const outputPath = join(options.runDir, `finalized${EXTENSIONS[options.outputType]}`);
    copyFileAtomic(options.stagedPath, outputPath);
    if (options.outputType !== "html") {
        const dependencies: FinalizedDependencyManifest = {
            version: 1,
            runId: session.runId,
            dependencies: {"@chenglou/pretext": FINALIZED_PRETEXT_VERSION},
        };
        writeFileAtomic(join(options.runDir, "dependencies.json"), `${JSON.stringify(dependencies, null, 2)}\n`);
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
    writeFileAtomic(join(options.runDir, "finalized.json"), `${JSON.stringify(metadata, null, 2)}\n`);
    return metadata;
}

export function readFinalizedDesign(runDir: string): FinalizedDesignMetadata {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, "finalized.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read finalized design in ${runDir}: ${(error as Error).message}`);
    }
    const metadata = parseMetadata(parsed, runDir);
    if (!metadata) {throw new Error(`invalid finalized output or dependencies for design run ${basename(runDir)}`);}
    return metadata;
}

export function readFinalizedDependencies(runDir: string): FinalizedDependencies {
    const metadata = readFinalizedDesign(runDir);
    if (metadata.outputType === "html") {return {};}
    const manifest = readDependencyManifest(runDir, metadata.runId);
    if (!manifest) {throw new Error(`invalid finalized dependencies for design run ${basename(runDir)}`);}
    return {...manifest.dependencies};
}

export function listFinalizedDesigns(stateRoot: string, slug: string): ListedFinalizedDesign[] {
    const found: ListedFinalizedDesign[] = [];
    for (const run of listDesignRuns(stateRoot, slug)) {
        try {
            found.push({...run, metadata: readFinalizedDesign(run.runDir)});
        } catch {}
    }
    return found;
}

export function resolveFinalizedDesign(
    stateRoot: string,
    slug: string,
    runId: string,
): ListedFinalizedDesign | null {
    const matches = listFinalizedDesigns(stateRoot, slug)
        .filter((item) => item.metadata.runId === runId);
    if (matches.length > 1) {throw new Error(`finalized design run ID is ambiguous: ${runId}`);}
    return matches[0] ?? null;
}

export function listFinalizedForPlan(
    stateRoot: string,
    slug: string,
    plan: string,
): ListedFinalizedDesign[] {
    if (basename(plan) !== plan || !plan.trim()) {throw new Error("selected Plan must be a basename");}
    return listFinalizedDesigns(stateRoot, slug).filter((item) => item.session.plan === plan);
}
