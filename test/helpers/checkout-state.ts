// * @fileoverview 采集并比较仓库检出状态
import {createHash} from "node:crypto";
import {lstatSync, readFileSync, readlinkSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

export interface CheckoutFileFingerprint {
    path: string;
    kind: "file" | "symlink" | "other" | "missing";
    mode?: number;
    size?: number;
    sha256?: string;
    target?: string;
}

export interface CheckoutStateSnapshot {
    head: string;
    symbolicHead: string;
    refs: string;
    status: string;
    indexEntries: string;
    indexDiff: string;
    worktreeDiff: string;
    trackedDiff: string;
    localConfig: string;
    tracked: CheckoutFileFingerprint[];
    untracked: CheckoutFileFingerprint[];
}

function sha256(value: string | Buffer): string {
    return createHash("sha256").update(value).digest("hex");
}

function git(root: string, args: readonly string[], allowExitOne = false): Buffer {
    const result = spawnSync("git", args, {
        cwd: root,
        encoding: "buffer",
        maxBuffer: 64 * 1024 * 1024,
    });
    if (result.status !== 0 && !(allowExitOne && result.status === 1)) {
        throw new Error(
            `git ${args.join(" ")} failed (${result.status ?? "signal"}): ` +
            Buffer.from(result.stderr ?? "").toString("utf8"),
        );
    }
    return Buffer.from(result.stdout ?? "");
}

function listedPaths(root: string, args: readonly string[]): string[] {
    return git(root, args).toString("utf8")
        .split("\0")
        .filter(Boolean)
        .sort();
}

function fingerprint(root: string, path: string): CheckoutFileFingerprint {
    const absolute = join(root, path);
    try {
        const stat = lstatSync(absolute);
        const mode = stat.mode & 0o7777;
        if (stat.isSymbolicLink()) {
            return {path, kind: "symlink", mode, target: readlinkSync(absolute)};
        }
        if (stat.isFile()) {
            return {
                path,
                kind: "file",
                mode,
                size: stat.size,
                sha256: sha256(readFileSync(absolute)),
            };
        }
        return {path, kind: "other", mode};
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return {path, kind: "missing"};
        throw error;
    }
}

/**
 * Capture refs, index state, and exact tracked/non-ignored-untracked bytes without storing contents.
 * Git-ignored files are intentionally outside the checkout comparison.
 */
export function checkoutStateSnapshot(root: string): CheckoutStateSnapshot {
    const trackedPaths = listedPaths(root, ["ls-files", "-z"]);
    const untrackedPaths = listedPaths(root, [
        "ls-files", "--others", "--exclude-standard", "-z",
    ]);
    const text = (args: readonly string[], allowExitOne = false): string =>
        git(root, args, allowExitOne).toString("utf8");
    const digest = (args: readonly string[]): string => sha256(git(root, args));

    return {
        head: text(["rev-parse", "HEAD"]).trim(),
        symbolicHead: text(["symbolic-ref", "--quiet", "HEAD"], true).trim(),
        refs: text(["for-each-ref", "--format=%(refname):%(objectname)", "refs"]),
        status: text(["status", "--porcelain=v1", "--untracked-files=all"]),
        indexEntries: digest(["ls-files", "--stage", "-z"]),
        indexDiff: digest(["diff", "--binary", "--no-ext-diff", "--cached", "HEAD", "--"]),
        worktreeDiff: digest(["diff", "--binary", "--no-ext-diff", "--"]),
        trackedDiff: digest(["diff", "--binary", "--no-ext-diff", "HEAD", "--"]),
        localConfig: digest(["config", "--local", "--null", "--list"]),
        tracked: trackedPaths.map((path) => fingerprint(root, path)),
        untracked: untrackedPaths.map((path) => fingerprint(root, path)),
    };
}
