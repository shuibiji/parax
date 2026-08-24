#!/usr/bin/env bun
import {createHash} from "node:crypto";
import {existsSync, mkdirSync, readFileSync} from "node:fs";
import {dirname, join} from "node:path";

import {build} from "esbuild";
import {
    PRETEXT_ASSET_SHA256,
    PRETEXT_LICENSE_SHA256,
    PRETEXT_NPM_INTEGRITY,
    PRETEXT_VERSION,
} from "../lib/pretext-contract.ts";
import {writeFileAtomic} from "../lib/file-transaction.ts";

export {
    PRETEXT_ASSET_SHA256,
    PRETEXT_LICENSE_SHA256,
    PRETEXT_NPM_INTEGRITY,
    PRETEXT_VERSION,
} from "../lib/pretext-contract.ts";

export interface BuildPretextOptions {
    repoRoot?: string;
    assetsRoot?: string;
    check?: boolean;
}

export interface PretextAssetPaths {
    jsPath: string;
    licensePath: string;
}

function sha256(value: string | Uint8Array): string {
    return createHash("sha256").update(value).digest("hex");
}

function equalFile(path: string, expected: Uint8Array): boolean {
    return existsSync(path) && Buffer.from(readFileSync(path)).equals(Buffer.from(expected));
}

export async function buildPretextAssets(options: BuildPretextOptions = {}): Promise<PretextAssetPaths> {
    const repoRoot = options.repoRoot ?? join(import.meta.dir, "..");
    const packageRoot = join(repoRoot, "node_modules", "@chenglou", "pretext");
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
        name?: string;
        version?: string;
        license?: string;
    };
    if (manifest.name !== "@chenglou/pretext" || manifest.version !== PRETEXT_VERSION
        || manifest.license !== "MIT") {
        throw new Error(`unexpected Pretext package metadata: ${JSON.stringify(manifest)}`);
    }

    const licensePath = join(packageRoot, "LICENSE");
    const license = readFileSync(licensePath, "utf8");
    if (sha256(license) !== PRETEXT_LICENSE_SHA256) {
        throw new Error("Pretext license bytes do not match the audited package");
    }
    const licenseLines = license.trimEnd().split("\n");
    const banner = [
        "/*!",
        ` * @chenglou/pretext ${PRETEXT_VERSION}`,
        " *",
        ...licenseLines.map((line) => ` * ${line}`.trimEnd()),
        " */",
    ].join("\n");
    const result = await build({
        entryPoints: [join(packageRoot, "dist", "layout.js")],
        bundle: true,
        minify: true,
        format: "iife",
        globalName: "Pretext",
        banner: {js: banner},
        write: false,
    });
    const output = result.outputFiles?.[0]?.contents;
    if (!output || sha256(output) !== PRETEXT_ASSET_SHA256) {
        throw new Error("Pretext browser asset does not match the audited deterministic build");
    }

    const assetsRoot = options.assetsRoot ?? join(repoRoot, "assets", "pretext");
    const paths = {
        jsPath: join(assetsRoot, "pretext.js"),
        licensePath: join(assetsRoot, "LICENSE"),
    };
    if (options.check) {
        if (!equalFile(paths.jsPath, output) || !equalFile(paths.licensePath, Buffer.from(license))) {
            throw new Error("stale Pretext asset: run bun scripts/build-pretext.ts");
        }
        return paths;
    }

    mkdirSync(dirname(paths.jsPath), {recursive: true});
    writeFileAtomic(paths.jsPath, Buffer.from(output).toString("utf8"));
    writeFileAtomic(paths.licensePath, license);
    return paths;
}

if (import.meta.main) {
    try {
        const paths = await buildPretextAssets({check: process.argv.slice(2).includes("--check")});
        process.stdout.write(`${process.argv.includes("--check") ? "checked" : "built"} Pretext ${PRETEXT_VERSION}: ${paths.jsPath}\n`);
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
