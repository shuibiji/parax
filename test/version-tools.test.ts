/**
 * @fileoverview 版本三件套契约:parax-version-bump 的状态分类与双写、
 * parax-next-version 的号位运算与撞车语义、parax-pr-title-rewrite 的标题改写。
 * 纯函数直接 import 测;write/repair 与 CLI 入参契约走子进程真跑(不碰真仓库)。
 */
import {describe, test, expect} from "bun:test";
import {mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyState, VERSION_RE} from "../bin/parax-version-bump.ts";
import {parseVersion, bumpVersion, cmpVersion, pickNextSlot, markActiveSiblings, resolveVersionPath} from "../bin/parax-next-version.ts";
import {rewriteTitle} from "../bin/parax-pr-title-rewrite.ts";

const ROOT = join(import.meta.dir, "..");

describe("version-bump 状态分类(纯函数)", () => {
    test("VERSION 等于 base、无漂移 → FRESH", () => {
        expect(classifyState("1.2.3", "1.2.3", true, "1.2.3")).toBe("FRESH");
        expect(classifyState("1.2.3", "1.2.3", false, "")).toBe("FRESH");
    });
    test("VERSION 等于 base、package.json 却不同 → DRIFT_UNEXPECTED(手改绕过,必须停)", () => {
        expect(classifyState("1.2.3", "1.2.3", true, "9.9.9")).toBe("DRIFT_UNEXPECTED");
    });
    test("VERSION 已越过 base、package.json 同步 → ALREADY_BUMPED(重跑不重升)", () => {
        expect(classifyState("1.2.4", "1.2.3", true, "1.2.4")).toBe("ALREADY_BUMPED");
    });
    test("VERSION 已越过 base、package.json 落后 → DRIFT_STALE_PKG(半写,可修)", () => {
        expect(classifyState("1.2.4", "1.2.3", true, "1.2.3")).toBe("DRIFT_STALE_PKG");
    });
    test("VERSION_RE accepts three-part SemVer and rejects four-part versions", () => {
        expect(VERSION_RE.test("1.2.3")).toBe(true);
        expect(VERSION_RE.test("1.2.3.4")).toBe(false);
        expect(VERSION_RE.test("v1.2.3")).toBe(false);
    });
});

describe("version-bump write/repair(沙箱 CLI)", () => {
    test("write syncs VERSION and package.json; repair restores package drift", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-"));
        try {
            writeFileSync(join(dir, "package.json"), JSON.stringify({name: "x", version: "0.0.0"}) + "\n");
            const w = Bun.spawnSync(["bun", join(ROOT, "bin", "parax-version-bump.ts"), "write", "--version", "1.2.3"], {cwd: dir});
            expect(w.exitCode).toBe(0);
            expect(readFileSync(join(dir, "VERSION"), "utf8").trim()).toBe("1.2.3");
            expect((JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {version: string}).version).toBe("1.2.3");
            // 人为制造半写漂移,repair 应同步
            writeFileSync(join(dir, "package.json"), JSON.stringify({name: "x", version: "0.0.0"}) + "\n");
            const r = Bun.spawnSync(["bun", join(ROOT, "bin", "parax-version-bump.ts"), "repair"], {cwd: dir});
            expect(r.exitCode).toBe(0);
            expect((JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {version: string}).version).toBe("1.2.3");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });
    test("write rejects four-part versions and repair rejects malformed VERSION", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-vb-"));
        try {
            const w = Bun.spawnSync(["bun", join(ROOT, "bin", "parax-version-bump.ts"), "write", "--version", "1.2.3.4"], {cwd: dir});
            expect(w.exitCode).toBe(2);
            writeFileSync(join(dir, "VERSION"), "garbage\n");
            writeFileSync(join(dir, "package.json"), JSON.stringify({version: "1.0.0"}) + "\n");
            const r = Bun.spawnSync(["bun", join(ROOT, "bin", "parax-version-bump.ts"), "repair"], {cwd: dir});
            expect(r.exitCode).toBe(2);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("next-version 号位运算(纯函数)", () => {
    test("three-level bumps reset lower SemVer components", () => {
        expect(bumpVersion([1, 2, 3], "patch")).toEqual([1, 2, 4]);
        expect(bumpVersion([1, 2, 3], "minor")).toEqual([1, 3, 0]);
        expect(bumpVersion([1, 2, 3], "major")).toEqual([2, 0, 0]);
    });
    test("无认领 → 从 base 干净升一级", () => {
        const {version, reason} = pickNextSlot([1, 2, 3], [], "patch");
        expect(version).toEqual([1, 2, 4]);
        expect(reason).toContain("no collision");
    });
    test("队列已认领更高号 → 越过最高认领再升(保住 ship 时的级别意图)", () => {
        const {version, reason} = pickNextSlot([1, 2, 3], [[1, 2, 4], [1, 2, 5]], "patch");
        expect(version).toEqual([1, 2, 6]);
        expect(reason).toContain("bumped past claimed 1.2.5");
    });
    test("parseVersion accepts three components; cmpVersion compares each component", () => {
        expect(parseVersion("1.2.3")).toEqual([1, 2, 3]);
        expect(parseVersion("1.2.3.4")).toBeNull();
        expect(parseVersion("a.b.c")).toBeNull();
        expect(cmpVersion([1, 2, 3], [1, 2, 4])).toBeLessThan(0);
        expect(cmpVersion([2, 0, 0], [1, 9, 9])).toBeGreaterThan(0);
    });
    test("活跃兄弟判定 = 号领先 base 且 24h 内有提交且无开放 PR", () => {
        const now = Math.floor(Date.now() / 1000);
        const mk = (version: string, ts: number, pr: boolean) => ({path: "/x", branch: "b", version, last_commit_ts: ts, has_open_pr: pr, is_active: false});
        const out = markActiveSiblings([
            mk("1.2.4", now - 100, false),        // 领先+新鲜+无PR → active
            mk("1.2.4", now - 100, true),         // 有PR(已被队列计入)→ 不算
            mk("1.2.4", now - 200000, false),     // 超 24h → 不算
            mk("1.2.3", now - 100, false),        // 不领先 → 不算
        ], [1, 2, 3]);
        expect(out.map((s) => s.is_active)).toEqual([true, false, false, false]);
    });
    test("VERSION 路径解析优先级:旗标 > 钉子文件 > 默认", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-nv-"));
        try {
            expect(resolveVersionPath("sub/VERSION", dir)).toBe("sub/VERSION");
            expect(resolveVersionPath(undefined, dir)).toBe("VERSION");
            mkdirSync(join(dir, ".parax"), {recursive: true});
            writeFileSync(join(dir, ".parax", "version-path"), "packages/core/VERSION\n");
            expect(resolveVersionPath(undefined, dir)).toBe("packages/core/VERSION");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("pr-title-rewrite 三种情况(纯函数)", () => {
    test("已带正确前缀 → 不变", () => {
        expect(rewriteTitle("1.2.3", "v1.2.3 feat: x")).toBe("v1.2.3 feat: x");
    });
    test("带旧版本前缀 → 替换(两段/三段/四段都认)", () => {
        expect(rewriteTitle("1.2.3", "v1.2.2 feat: x")).toBe("v1.2.3 feat: x");
        expect(rewriteTitle("1.2.3", "v1.2.3.4 feat: x")).toBe("v1.2.3 feat: x");
        expect(rewriteTitle("1.2.3", "v1.2 feat: x")).toBe("v1.2.3 feat: x");
    });
    test("无前缀 → 前置;不误剥普通词和一段的 v5", () => {
        expect(rewriteTitle("1.2.3", "feat: x")).toBe("v1.2.3 feat: x");
        expect(rewriteTitle("1.2.3", "version 5 things")).toBe("v1.2.3 version 5 things");
        expect(rewriteTitle("1.2.3", "v5 things")).toBe("v1.2.3 v5 things");
    });
});

describe("pr-title-rewrite CLI 契约(沙箱)", () => {
    const run = (...args: string[]) => {
        const p = Bun.spawnSync(["bun", join(ROOT, "bin", "parax-pr-title-rewrite.ts"), ...args], {stdout: "pipe", stderr: "pipe"});
        return {code: p.exitCode, out: p.stdout.toString().trim()};
    };
    test("正常改写走 stdout,exit 0", () => {
        const r = run("1.2.3", "v1.2.2 feat: x");
        expect(r.code).toBe(0);
        expect(r.out).toBe("v1.2.3 feat: x");
    });
    test("畸形 NEW_VERSION 拒(exit 2):shell 元字符、嵌换行都算", () => {
        expect(run("1.2;rm", "feat: x").code).toBe(2);
        expect(run("1\nabc", "feat: x").code).toBe(2);
        expect(run("1.2.3.4", "feat: x").code).toBe(2);
    });
    test("参数不足拒(exit 2)", () => {
        expect(run("1.2.3").code).toBe(2);
    });
    test("标题尾随换行剥掉,输出恒定单个换行结尾", () => {
        const p = Bun.spawnSync(["bun", join(ROOT, "bin", "parax-pr-title-rewrite.ts"), "1.2.3", "feat: x\n"], {stdout: "pipe"});
        expect(p.stdout.toString()).toBe("v1.2.3 feat: x\n");
    });
});
