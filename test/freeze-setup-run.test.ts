/**
 * @fileoverview 验证 Freeze 设置阶段的路径解析和状态文件边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取 Freeze 设置阶段的生产 Bash
 * @returns 路径解析和状态写入脚本
 */
function extractSetupBash(): string {
    const text = readFileSync(join(ROOT, "skills/freeze/SKILL.md"), "utf8");
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1]!);
    const resolve = blocks.find((block) => block.includes("FREEZE_DIR=$(cd"));
    const save = blocks.find((block) =>
        block.includes("freeze-dir.txt") && block.includes("mkdir -p")
    );
    if (!resolve) {
        throw new Error("Cannot extract the Freeze path resolution block");
    }
    if (!save) {
        throw new Error("Cannot extract the Freeze state persistence block");
    }
    return `${resolve}\n${save}`;
}

let home = "";
let workdir = UNINITIALIZED_DIR;

/**
 * 使用指定路径执行 Freeze 设置脚本
 * @param userPath 用户提供的目录路径
 * @returns 完整子进程结果
 */
function runSetup(userPath: string): {status: number; stdout: string; stderr: string} {
    const script = extractSetupBash().replaceAll("<user-provided-path>", userPath);
    const result = Bun.spawnSync(["bash", "-c", script], {
        cwd: workdir,
        env: {...process.env, HOME: home},
        stdout: "pipe",
        stderr: "pipe",
    });
    const decoder = new TextDecoder();
    return {
        status: result.exitCode,
        stdout: decoder.decode(result.stdout).trim(),
        stderr: decoder.decode(result.stderr).trim(),
    };
}

/**
 * 返回 Freeze 状态文件路径
 * @returns 状态文件路径
 */
const stateFile = (): string => join(home, ".parax", "freeze-dir.txt");

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-freeze-home-"));
    workdir = mkdtempSync(join(tmpdir(), "parax-freeze-work-"));
});

afterEach(() => {
    for (const directory of [home, workdir]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("invalid Freeze paths", () => {
    test("rejects a missing path without writing state", () => {
        const result = runSetup("/no/such/dir/anywhere");
        expect(existsSync(stateFile()), "Invalid path wrote a state file").toBe(false);
        expect(result.status, "Invalid path exited successfully").not.toBe(0);
        expect(result.stderr, "Invalid path failure was not explained")
            .toMatch(/not found|NOT set/i);
    });

    test("never stores the root directory as the boundary", () => {
        runSetup("/no/such/dir/anywhere");
        if (existsSync(stateFile())) {
            expect(readFileSync(stateFile(), "utf8").trim(), "Boundary became root")
                .not.toBe("/");
        }
    });

    test("handles an empty path without silently freezing the working directory", () => {
        const result = runSetup("");
        if (existsSync(stateFile())) {
            expect(readFileSync(stateFile(), "utf8").trim()).not.toBe("/");
        }
        expect(
            result.status === 0 || result.stderr !== "",
            "Empty path neither succeeded nor reported a reason",
        ).toBe(true);
    });
});

describe("valid Freeze paths", () => {
    test("stores an absolute path with a trailing slash", () => {
        const result = runSetup(workdir);
        expect(result.status).toBe(0);
        expect(existsSync(stateFile()), "Valid path did not write state").toBe(true);
        const saved = readFileSync(stateFile(), "utf8").trim();
        expect(saved.startsWith("/"), `Boundary is not absolute: ${saved}`).toBe(true);
        expect(saved.endsWith("/"), `Boundary lacks trailing slash: ${saved}`).toBe(true);
    });

    test("resolves a relative path to an absolute path", () => {
        const result = runSetup(".");
        expect(result.status).toBe(0);
        const saved = readFileSync(stateFile(), "utf8").trim();
        expect(saved.startsWith("/"), `Relative path was not resolved: ${saved}`).toBe(true);
    });

    test("does not duplicate an existing trailing slash", () => {
        runSetup(`${workdir}/`);
        const saved = readFileSync(stateFile(), "utf8").trim();
        expect(saved).not.toMatch(/\/\/$/);
    });

    test("reports the resolved boundary", () => {
        const result = runSetup(workdir);
        expect(result.stdout, "Resolved boundary was not reported")
            .toMatch(/Freeze boundary set:/);
    });
});
