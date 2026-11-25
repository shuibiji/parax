/**
 * @fileoverview 验证 parax-config 的闭集和状态根合同
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    resolveGet,
    resolveInteractiveConfigSpecs,
    validateSet,
} from "../bin/parax-config.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

describe("parax-config tui_language", () => {
    test("defaults to system language selection", () => {
        expect(resolveGet({}, "tui_language")).toBe("auto");
    });

    test.each(["auto", "en", "zh-CN"])("accepts %s", (value) => {
        expect(validateSet("tui_language", value)).toBeNull();
    });

    test("rejects unsupported locales", () => {
        expect(validateSet("tui_language", "ja")).not.toBeNull();
    });
});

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
            const path = join(stateRoot, "config.json");
            expect(existsSync(path)).toBe(true);
            const before = readFileSync(path, "utf8");
            const inode = statSync(path).ino;
            expect(JSON.parse(before)).toMatchObject({branch_naming_default: "smart"});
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
            expect(readFileSync(path, "utf8")).toBe(before);
            expect(statSync(path).ino).toBe(inode);
            expect(existsSync(join(home, ".parax", "config.json"))).toBe(false);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
