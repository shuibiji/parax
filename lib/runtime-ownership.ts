/**
 * @fileoverview Shared ownership proof for setup, repair, and uninstall runtime roots.
 * A well-known path or parax-* prefix alone never proves ownership.
 */
import {lstatSync, readFileSync, readlinkSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import type {HostConfig} from "../scripts/host-config.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

export type RuntimeInstallation =
    | {method: "git"; source: string}
    | {method: "npm"; mode: "global" | "npx"}
    | {method: "package"};

export function isParaxPackageName(value: unknown): value is string {
    return typeof value === "string" && ["parax", "parax-skills"].includes(value);
}

export function readParaxPackageName(root: string): string | null {
    try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {name?: unknown};
        return isParaxPackageName(pkg.name) ? pkg.name : null;
    } catch {
        return null;
    }
}

export function runtimeRoot(host: HostConfig): string {
    return join(homedir(), host.globalRoot);
}

/** existsSync follows symlinks; ownership checks must also see a broken foreign symlink. */
export function pathEntryExists(path: string): boolean {
    try {
        lstatSync(path);
        return true;
    } catch {
        return false;
    }
}

/** Current marker is authoritative; the bin link recognizes pre-marker npm installs. */
export function isOwnedRuntime(host: HostConfig): boolean {
    const root = runtimeRoot(host);
    try {
        const marker = JSON.parse(readFileSync(join(root, ".parax-owned.json"), "utf8")) as {
            package?: unknown;
        };
        if (isParaxPackageName(marker.package)) {
            return true;
        }
    } catch { /* no current ownership marker */ }

    try {
        if (!lstatSync(join(root, "bin")).isSymbolicLink()) {
            return false;
        }
        const source = resolve(root, readlinkSync(join(root, "bin")));
        return readParaxPackageName(dirname(source)) !== null;
    } catch {
        return false;
    }
}

export function writeRuntimeOwnership(
    host: HostConfig,
    sourceRoot: string,
    installation: RuntimeInstallation = {method: "npm", mode: "global"},
): void {
    const root = runtimeRoot(host);
    const marker = join(root, ".parax-owned.json");
    const sourcePackage = JSON.parse(
        readFileSync(join(sourceRoot, "package.json"), "utf8"),
    ) as {name?: unknown; version?: unknown};
    const normalizedInstallation: Exclude<RuntimeInstallation, {method: "package"}> =
        installation.method === "git"
            ? {method: "git", source: resolve(installation.source)}
            : installation.method === "npm"
                ? {method: "npm", mode: installation.mode}
                : {method: "npm", mode: "global"};
    withFileLock(marker, "parax setup ownership", () => {
        writeFileAtomic(
            marker,
            JSON.stringify({
                package: isParaxPackageName(sourcePackage.name)
                    ? sourcePackage.name
                    : "parax-skills",
                version: typeof sourcePackage.version === "string"
                    ? sourcePackage.version
                    : "unknown",
                host: host.name,
                installation: normalizedInstallation,
            }, null, 2) + "\n",
        );
    });
}
