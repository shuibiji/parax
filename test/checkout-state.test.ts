/**
 * @fileoverview Checkout snapshots distinguish dirty bytes even when porcelain status does not.
 *
 * Tier: gate. Cost: free. Method: mutate tracked and untracked bytes in an isolated Git repository
 * while their status shapes stay constant, then compare the shared E2E safety snapshots.
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";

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
            writeFileSync(join(root, "untracked.txt"), "first untracked bytes\n");
            const first = checkoutStateSnapshot(root);

            writeFileSync(join(root, "src", "tracked.txt"), "second dirty bytes\n");
            writeFileSync(join(root, "untracked.txt"), "second untracked bytes\n");
            const second = checkoutStateSnapshot(root);

            expect(second.status).toBe(first.status);
            expect(second.trackedDiff).not.toBe(first.trackedDiff);
            expect(second.untracked).not.toEqual(first.untracked);
            expect(second).not.toEqual(first);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
