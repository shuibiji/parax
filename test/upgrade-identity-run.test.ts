/*
 * @fileoverview Production upgrade verifies npm package identity before any installation command.
 *
 * Tier: gate. Cost: free. Method: owned runtime fixture + npm argv recorder + production CLI.
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UPGRADE = join(ROOT, "bin", "parax-upgrade.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
    description: string;
};
const skill = (): string => readFileSync(join(ROOT, "skills/parax-upgrade/SKILL.md"), "utf8");

let sandbox = UNINITIALIZED_DIR;
let runtimeRoot = UNINITIALIZED_DIR;
let binDir = UNINITIALIZED_DIR;
let env: LifecycleEnvironment;

/**
 * 取升级技能中的指定步骤
 * @param number 步骤编号
 */
function step(number: number): string {
    const text = skill();
    const match = new RegExp(`^### Step ${number}: .*$`, "m").exec(text);
    if (!match) {
        throw new Error(`missing Step ${number} in parax-upgrade product`);
    }
    const end = text.indexOf("\n### ", match.index + match[0].length);
    return end < 0 ? text.slice(match.index) : text.slice(match.index, end);
}

/**
 * 写入一个可识别的 npm 全局安装运行时
 * @param description 本地包描述；null 表示缺失字段
 */
function stubRuntime(description: string | null): void {
    const manifest: Record<string, string> = {
        name: PACKAGE.name,
        version: PACKAGE.version,
    };
    if (description !== null) {
        manifest.description = description;
    }
    writeFileSync(join(runtimeRoot, "package.json"), JSON.stringify(manifest));
    writeFileSync(join(runtimeRoot, ".parax-owned.json"), JSON.stringify({
        package: PACKAGE.name,
        version: PACKAGE.version,
        host: "claude",
        installation: {method: "npm", mode: "global"},
    }));
}

/**
 * 安装会记录参数的 npm 命令桩
 * @param descriptionOutput description 查询输出
 * @param descriptionExit description 查询退出码
 */
function stubNpm(descriptionOutput: string, descriptionExit = 0): void {
    const path = join(binDir, "npm");
    const calls = join(binDir, "npm.argv");
    writeFileSync(path, `#!/usr/bin/env bun
import {appendFileSync} from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, args.join(" ") + "\\n");
if (args[0] === "view" && args[2] === "description") {
    process.stdout.write(${JSON.stringify(descriptionOutput)});
    process.exit(${descriptionExit});
}
if (args[0] === "view" && args[2] === "version") {
    process.stdout.write(${JSON.stringify(PACKAGE.version)});
    process.exit(0);
}
process.exit(91);
`);
    chmodSync(path, 0o755);
}

/**
 * 读取 npm 命令桩收到的参数
 */
function npmCalls(): string[] {
    const path = join(binDir, "npm.argv");
    return existsSync(path)
        ? readFileSync(path, "utf8").split("\n").filter(Boolean)
        : [];
}

/**
 * 执行生产升级命令
 */
function runUpgrade(): {exitCode: number; stdout: string; stderr: string} {
    const child = Bun.spawnSync([process.execPath, UPGRADE], {
        cwd: sandbox,
        env: {
            ...process.env,
            ...env,
            PATH: `${binDir}:${process.env.PATH ?? ""}`,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-id-"));
    env = lifecycleEnvironment(sandbox);
    runtimeRoot = join(env.HOME, ".parax", "runtime");
    binDir = join(sandbox, "fake-bin");
    mkdirSync(runtimeRoot, {recursive: true});
    mkdirSync(binDir, {recursive: true});
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("npm upgrade identity gate", () => {
    test("rejects a registry package with a different description before install", () => {
        stubRuntime(PACKAGE.description);
        stubNpm("a different project");
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("identity could not be verified");
        expect(npmCalls()).toEqual([`view ${PACKAGE.name} description`]);
        expect(npmCalls().join("\n")).not.toContain("install");
    });

    test("accepts exact identity and checks the version without installing a downgrade", () => {
        stubRuntime(PACKAGE.description);
        stubNpm(PACKAGE.description);
        const result = runUpgrade();
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain("PARAX_ALREADY_CURRENT");
        expect(npmCalls()).toEqual([
            `view ${PACKAGE.name} description`,
            `view ${PACKAGE.name} version`,
        ]);
    });

    test("fails closed when the installed manifest lacks its description", () => {
        stubRuntime(null);
        stubNpm(PACKAGE.description);
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(npmCalls()).toEqual([]);
    });

    test("treats a failed registry query as failure even when it printed matching text", () => {
        stubRuntime(PACKAGE.description);
        stubNpm(PACKAGE.description, 1);
        const result = runUpgrade();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("identity check failed");
        expect(npmCalls()).toEqual([`view ${PACKAGE.name} description`]);
        expect(npmCalls().join("\n")).not.toContain("install");
    });

    test("requires an exact description match", () => {
        stubRuntime(PACKAGE.description);
        stubNpm(`${PACKAGE.description}.`);
        expect(runUpgrade().exitCode).not.toBe(0);
        expect(npmCalls().join("\n")).not.toContain("install");
    });
});

describe("upgrade product routing", () => {
    test("runs the production upgrader instead of embedding an npm-only mutation", () => {
        const section = step(3);
        expect(section).toContain("bun ${PARAX_ROOT}/bin/parax-upgrade.ts");
        expect(section).toContain("global npm installs");
        expect(section).toContain("one-shot npx installs");
        expect(section).toContain("Git source installs");
        expect(section).not.toContain("npm install -g");
    });

    test("documents identity verification, fast-forward-only Git, and Runtime rollback", () => {
        const section = step(3);
        expect(section).toMatch(/verifies package\/source identity before changing anything/);
        expect(section).toMatch(/fast-forward only/);
        expect(section).toMatch(/restored if repair fails/);
        expect(section).toMatch(/Exit non-zero → \*\*STOP/);
    });

    test("auto-upgrade skips only the question and retains the identity gate", () => {
        const text = skill();
        expect(text).toMatch(/auto-upgrade skips the \*question\*, never the identity gate/);
        expect(text).toMatch(/installation-source identity check still runs/);
    });
});

describe("standalone upgrade routing", () => {
    test("forces a fresh check when direct invocation has no available-version line", () => {
        const text = skill();
        expect(text).toMatch(/## Standalone invocation/);
        expect(text).toMatch(/parax-upgrade-check\.ts --force/);
        expect(text).toMatch(/deletes the cache and the snooze file, and overrides `update_check: false`/);
    });

    test("does not install after a silent or just-upgraded check result", () => {
        const text = skill();
        expect(text).toMatch(/JUST_UPGRADED <old> <new>`[\s\S]{0,120}do not re-install/);
        expect(text).toMatch(/No output →[\s\S]{0,600}[Dd]o NOT run\s+`npm install`/);
        expect(text).toMatch(/NOT proof the install is current/);
        expect(text).toMatch(/registry unreachable or timed out/);
    });

    test("automatic preamble checks remain governed by update_check", () => {
        expect(skill()).toMatch(/[Aa]utomatic checks from the preamble omit `--force`/);
        const preamble = readFileSync(join(ROOT, "skills", "review", "SKILL.md"), "utf8");
        const checks = [...preamble.matchAll(/parax-upgrade-check\.ts[^\n`]*/g)].map((match) => match[0]);
        expect(checks.length).toBeGreaterThan(0);
        for (const check of checks) {
            expect(check).not.toContain("--force");
        }
    });

    test("reports both post-upgrade lines without repeating the install", () => {
        const text = skill();
        expect(text).toMatch(/Report both lines/i);
        expect(text).toMatch(/run Step 1 for neither/i);
        expect(text).toMatch(/a second install would redo it/i);
    });
});
