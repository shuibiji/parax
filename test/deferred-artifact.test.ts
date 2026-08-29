/**
 * @fileoverview 验证延期台账写入和并发事务安全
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

/**
 * 在夹具仓库中执行 Git 命令
 * @param args Git 参数
 */
function git(...args: string[]): void {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 构造延期台账子进程环境
 * @returns 环境变量
 */
function env(): Record<string, string> {
    return {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
}

/**
 * 写入延期台账记录
 * @param record 台账记录
 * @returns 子进程状态和输出
 */
function write(record: unknown): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bun", [CLI, "write"], {
        cwd: repo,
        input: JSON.stringify(record),
        encoding: "utf8",
        env: env(),
    });
    return {status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

/**
 * 返回项目延期台账路径
 * @returns 延期台账路径
 */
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
    for (const dir of [home, repo]) {
        rmSync(dir, {recursive: true, force: true});
    }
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
        expect(text).toBe([
            "# Deferred Requirements",
            "",
            "## Enable regional failover",
            "- **Why now is wrong:** The secondary region has no replicated database yet",
            "- **Unblocks when:** Replication is live and a failover drill passes",
            "",
        ].join("\n"));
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

    /**
     * 验证已有错误结构不会被覆盖
     */
    test("rejects a malformed existing ledger without changing it", () => {
        const target = deferredFile();
        mkdirSync(join(home, ".parax", "projects", "acme-widget"), {recursive: true});
        const malformed = [
            "# Deferred Requirements",
            "",
            "## Existing requirement",
            "- **Why now is wrong:** Missing unblock field",
            "",
        ].join("\n");
        writeFileSync(target, malformed);

        const result = write({
            requirement: "New requirement",
            reason: "A dependency is missing",
            unblocks_when: "The dependency is ready",
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("existing deferred.md is malformed");
        expect(readFileSync(target, "utf8")).toBe(malformed);
    });

    test("rejects noncanonical existing ledger bytes without changing them", () => {
        const target = deferredFile();
        mkdirSync(join(home, ".parax", "projects", "acme-widget"), {recursive: true});
        const valid = [
            "# Deferred Requirements",
            "",
            "## Existing requirement",
            "- **Why now is wrong:** A dependency is missing",
            "- **Unblocks when:** The dependency is ready",
            "",
        ].join("\n");
        const mutations = [
            valid.slice(0, -1),
            `${valid}\n`,
            valid.replaceAll("\n", "\r\n"),
            valid.replace("A dependency", "A\0dependency"),
        ];
        for (const malformed of mutations) {
            expect(malformed, "DEFER byte mutation did not change the fixture").not.toBe(valid);
            writeFileSync(target, malformed);
            const result = write({
                requirement: "New requirement",
                reason: "Another dependency is missing",
                unblocks_when: "The other dependency is ready",
            });
            expect(result.status).not.toBe(0);
            expect(result.stderr).toContain("existing deferred.md is malformed");
            expect(readFileSync(target, "utf8")).toBe(malformed);
        }
    });

    /**
     * 验证错误输入不会留下部分文件
     */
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
            {requirement: "x", reason: "y", unblocks_when: "z", unexpected: true},
            {requirement: "x\0", reason: "y", unblocks_when: "z"},
        ]) {
            expect(write(bad).status).not.toBe(0);
            expect(existsSync(deferredFile())).toBe(false);
        }
    });
});
