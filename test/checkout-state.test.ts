/**
 * @fileoverview 验证 Git 状态形状不变时检出快照仍能区分脏文件字节
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";

/**
 * 在隔离仓库中执行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
}

describe("exact checkout state snapshots", () => {
    test("tracked and untracked byte changes are observable with unchanged status shapes", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-checkout-state-"));
        try {
            mkdirSync(join(root, "src"), {recursive: true});
            git(root, "init", "-q", "-b", "main");
            git(root, "config", "user.name", "parax test");
            git(root, "config", "user.email", "test@parax.invalid");
            writeFileSync(join(root, "src", "tracked.txt"), "base\n");
            git(root, "add", "src/tracked.txt");
            git(root, "commit", "-q", "-m", "fixture");

            writeFileSync(join(root, "src", "tracked.txt"), "first dirty bytes\n");
            writeFileSync(join(root, "untracked.txt"), Buffer.from([0x00, 0xfe]));
            const first = checkoutStateSnapshot(root);

            writeFileSync(join(root, "src", "tracked.txt"), "second dirty bytes\n");
            writeFileSync(join(root, "untracked.txt"), Buffer.from([0x00, 0xff]));
            const second = checkoutStateSnapshot(root);

            expect(second.status).toBe(first.status);
            expect(second.trackedDiff).not.toBe(first.trackedDiff);
            expect(first.untracked[0]?.bytes).toBe("\x00\xfe");
            expect(second.untracked[0]?.bytes).toBe("\x00\xff");
            expect(second).not.toEqual(first);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
