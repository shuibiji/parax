/**
 * @fileoverview 验证 parax-config 的闭集和状态根合同
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withAccountDbReadOnly} from "../lib/db";
import {
    resolveGet,
    resolveInteractiveConfigSpecs,
    validateSet,
} from "../bin/parax-config.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

describe("parax-config closed and unknown keys", () => {
    test("rejects an unsupported closed-key value", () => {
        expect(validateSet("codex_reviews", "bogus")).not.toBeNull();
    });

    test("accepts a supported closed-key value", () => {
        expect(validateSet("codex_reviews", "disabled")).toBeNull();
    });

    test("rejects an unknown key", () => {
        expect(validateSet("nonexistent_key", "x")).not.toBeNull();
    });
});

describe("parax-config skip_eng_review", () => {
    test("defaults to false and accepts only booleans", () => {
        expect(resolveGet({}, "skip_eng_review")).toBe("false");
        expect(validateSet("skip_eng_review", "true")).toBeNull();
        expect(validateSet("skip_eng_review", "false")).toBeNull();
        expect(validateSet("skip_eng_review", "enabled")).not.toBeNull();
    });
});

describe("parax-config branch naming", () => {
    test("defaults to ask and exposes ask plus smart", () => {
        expect(resolveGet({}, "branch_naming_default")).toBe("ask");
        expect(validateSet("branch_naming_default", "ask")).toBeNull();
        expect(validateSet("branch_naming_default", "smart")).toBeNull();
        expect(validateSet("branch_naming_default", "conventional")).not.toBeNull();
        expect(resolveInteractiveConfigSpecs({})
            .find(({key}) => key === "branch_naming_default"))
            .toMatchObject({
                current: "ask",
                defaultValue: "ask",
                values: ["ask", "smart"],
            });
    });
});

describe("parax-config state root", () => {
    test.each(["unreachable", "malformed"])("reports a single storage error for %s input", (kind) => {
        const root = mkdtempSync(join(tmpdir(), "parax-config-error-"));
        try {
            const path = join(root, "account.db");
            writeFileSync(path, "{broken");
            const state = kind === "unreachable" ? path : root;
            const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "get", "update_check"], {
                env: {...process.env, HOME: root, PARAX_STATE_ROOT: state},
            });
            expect(result.exitCode).toBe(1);
            expect(result.stdout.toString()).toBe("");
            const message = result.stderr.toString().trimEnd();
            expect(message.split("\n")).toHaveLength(1);
            expect(message).toContain(kind === "unreachable" ? "ENOTDIR" : "file is not a database");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("reads and writes configuration under PARAX_STATE_ROOT", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-config-root-"));
        const stateRoot = join(sandbox, "state");
        const home = join(sandbox, "home");
        try {
            const set = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax-config.ts"),
                "set",
                "branch_naming_default",
                "smart",
            ], {
                cwd: sandbox,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(set.exitCode, set.stderr.toString()).toBe(0);
            const path = join(stateRoot, "account.db");
            expect(existsSync(path)).toBe(true);
            const before = withAccountDbReadOnly(stateRoot, (db) => db.query("SELECT * FROM parax_user_configs").get());
            const inode = statSync(path).ino;
            expect(before).toMatchObject({branch_naming_default: "smart"});
            const repeated = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax-config.ts"),
                "set",
                "branch_naming_default",
                "smart",
            ], {
                cwd: sandbox,
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(repeated.exitCode, repeated.stderr.toString()).toBe(0);
            expect(withAccountDbReadOnly(stateRoot, (db) => db.query("SELECT * FROM parax_user_configs").get())).toEqual(before);
            expect(statSync(path).ino).toBe(inode);
            expect(existsSync(join(home, ".parax", "account.db"))).toBe(false);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
