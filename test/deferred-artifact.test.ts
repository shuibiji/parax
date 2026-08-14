/**
 * @fileoverview Production deferred-ledger writer behavior and concurrent transaction safety.
 *
 * Tier: gate · Cost: free · Method: isolated git repositories + production CLI subprocesses
 * against one shared project ledger, including simultaneous writers released from one lock.
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-deferred.ts");

let home = "";
let repo = UNINITIALIZED_DIR;

function git(...args: string[]): void {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
}

function env(): Record<string, string> {
    return {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
}

function write(record: unknown): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bun", [CLI, "write"], {
        cwd: repo,
        input: JSON.stringify(record),
        encoding: "utf8",
        env: env(),
    });
    return {status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

function deferredFile(): string {
    return join(home, ".parax", "projects", "acme-widget", "deferred.md");
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-deferred-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-deferred-repo-"));
    git("init", "-q", "-b", "feature/defer");
    git("config", "user.name", "parax test");
    git("config", "user.email", "parax@test.invalid");
    git("remote", "add", "origin", "https://example.com/acme/widget.git");
    git("commit", "-q", "--allow-empty", "-m", "seed");
});

afterEach(() => {
    for (const dir of [home, repo]) { rmSync(dir, {recursive: true, force: true}); }
});

describe("DEFER deferred.md artifact", () => {
    test("production writer uses the project bucket and writes the fixed three-part record", () => {
        const result = write({
            requirement: "Enable regional failover",
            reason: "The secondary region has no replicated database yet",
            unblocks_when: "Replication is live and a failover drill passes",
        });
        expect(result.status, result.stderr).toBe(0);
        expect(existsSync(deferredFile())).toBe(true);

        const text = readFileSync(deferredFile(), "utf8");
        expect(text).toStartWith("# Deferred Requirements\n");
        expect(text).toContain("## Enable regional failover");
        expect(text).toContain("- **Why now is wrong:** The secondary region has no replicated database yet");
        expect(text).toContain("- **Unblocks when:** Replication is live and a failover drill passes");
    });

    test("later records append and replaying the same record is idempotent", () => {
        const first = {
            requirement: "Enable regional failover",
            reason: "Replication is missing",
            unblocks_when: "Replication is live",
        };
        expect(write(first).status).toBe(0);
        const once = readFileSync(deferredFile(), "utf8");
        expect(write(first).status).toBe(0);
        expect(readFileSync(deferredFile(), "utf8")).toBe(once);

        expect(write({
            requirement: "Move audit logs to cold storage",
            reason: "Retention policy is not approved",
            unblocks_when: "Legal approves the retention period",
        }).status).toBe(0);
        const twice = readFileSync(deferredFile(), "utf8");
        expect(twice).toContain("## Enable regional failover");
        expect(twice).toContain("## Move audit logs to cold storage");
        expect(twice.indexOf("## Enable regional failover"))
            .toBeLessThan(twice.indexOf("## Move audit logs to cold storage"));
    });

    test("simultaneous distinct writers preserve every record", async () => {
        const target = deferredFile();
        const lockDir = `${target}.lock`;
        mkdirSync(lockDir, {recursive: true});
        writeFileSync(join(lockDir, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "test-release-gate",
            createdAt: Date.now(),
        })}\n`);

        const children = Array.from({length: 12}, (_, index) => {
            const child = Bun.spawn(["bun", CLI, "write"], {
                cwd: repo,
                env: env(),
                stdin: new Blob([JSON.stringify({
                    requirement: `Requirement ${index}`,
                    reason: `Reason ${index}`,
                    unblocks_when: `Condition ${index}`,
                })]),
                stdout: "pipe",
                stderr: "pipe",
            });
            return child;
        });
        await Bun.sleep(100);
        rmSync(lockDir, {recursive: true, force: true});
        const exits = await Promise.all(children.map((child) => child.exited));
        expect(exits).toEqual(Array(12).fill(0));

        const text = readFileSync(target, "utf8");
        for (let index = 0; index < 12; index++) {
            expect(text).toContain(`## Requirement ${index}`);
        }
        expect(text.match(/^## Requirement /gm)).toHaveLength(12);
    });

    test("invalid JSON and missing, empty, or non-string fields leave no partial file", () => {
        const badJson = spawnSync("bun", [CLI, "write"], {
            cwd: repo,
            input: '{"requirement":',
            encoding: "utf8",
            env: env(),
        });
        expect(badJson.status).not.toBe(0);
        expect(existsSync(deferredFile())).toBe(false);

        for (const bad of [
            {requirement: "x", reason: "y"},
            {requirement: "", reason: "y", unblocks_when: "z"},
            {requirement: "x", reason: 1, unblocks_when: "z"},
        ]) {
            expect(write(bad).status).not.toBe(0);
            expect(existsSync(deferredFile())).toBe(false);
        }
    });
});
