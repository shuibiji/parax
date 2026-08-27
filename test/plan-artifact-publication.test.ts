/**
 * @fileoverview 验证计划草稿在原子发布前保持不可发现
 */
// 层级：gate · 成本：免费 · 方法：在隔离仓库运行散文中的生产 Bash
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan", "sections", "plan-writing.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan", "sections", "plan-writing.md");
const dirs: string[] = [];

/**
 * 提取带标记的生产 Bash 片段
 * @param text 模板正文
 * @param marker 片段标记
 * @returns Bash 片段
 */
function markedBash(text: string, marker: string): string {
    const start = `# PARAX_${marker}_BEGIN`;
    const end = `# PARAX_${marker}_END`;
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    expect(from, `${start} missing`).toBeGreaterThanOrEqual(0);
    expect(to, `${end} missing`).toBeGreaterThan(from);
    return text.slice(from, to + end.length);
}

/**
 * 解析键值输出
 * @param stdout 标准输出
 * @returns 键值映射
 */
function values(stdout: string): Record<string, string> {
    return Object.fromEntries(stdout.trim().split("\n").filter(Boolean).map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
    }));
}

/**
 * 创建隔离 Git 计划夹具
 * @returns 夹具路径
 */
function fixture(): {root: string; home: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-publication-"));
    dirs.push(root);
    const home = join(root, "home");
    mkdirSync(home);
    /**
     * 运行夹具 Git 命令
     * @param args Git 参数
     */
    const git = (...args: string[]) => {
        const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 10_000});
        expect(result.status, result.stderr).toBe(0);
    };
    git("init", "-b", "main");
    git("config", "user.name", "plan fixture");
    git("config", "user.email", "plan@fixture.test");
    writeFileSync(join(root, "README.md"), "# fixture\n");
    git("add", "README.md");
    git("commit", "-m", "seed");
    return {root, home};
}

/**
 * 执行提取出的生产 Bash
 * @param fx 隔离夹具
 * @param block Bash 片段
 * @param extraEnv 附加环境变量
 * @returns 命令结果
 */
function runBlock(
    fx: {root: string; home: string},
    block: string,
    extraEnv: Record<string, string> = {},
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.home, PARAX_ROOT: ROOT, ...extraEnv},
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
}

/**
 * 创建固定失败的 mv 命令夹具
 * @param fx 隔离夹具
 * @returns 环境变量和调用轨迹路径
 */
function failingMv(
    fx: {root: string; home: string},
): {env: Record<string, string>; trace: string} {
    const bin = join(fx.root, "failing-mv-bin");
    const trace = join(fx.root, "mv.trace");
    mkdirSync(bin);
    writeFileSync(
        join(bin, "mv"),
        `#!/bin/sh\nprintf '%s\n' "$@" > "$PARAX_MV_TRACE"\nexit 73\n`,
        {mode: 0o755},
    );
    return {
        env: {PATH: `${bin}:${process.env.PATH ?? ""}`, PARAX_MV_TRACE: trace},
        trace,
    };
}

/**
 * 定位隔离仓库中的当前计划
 * @param fx 隔离夹具
 * @param dir 计划目录
 * @returns 定位命令输出
 */
function locate(fx: {root: string; home: string}, dir: string): string {
    const result = spawnSync(
        "bun",
        [join(ROOT, "bin", "parax-plan-locate.ts"), "--dir", dir, "--branch", "main"],
        {
            cwd: fx.root,
            encoding: "utf8",
            timeout: 20_000,
            env: {...process.env, HOME: fx.home},
        },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan artifact publication", () => {
    test("the production publish step rejects an empty staged draft", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const fx = fixture();
        const prepared = values(runBlock(
            fx,
            markedBash(template, "PLAN_PREPARE_WRITE"),
        ).stdout);
        const planFile = prepared["PLAN_FILE"]!;
        const planTemp = prepared["PLAN_TEMP"]!;
        writeFileSync(planTemp, "   \n");

        const result = runBlock(fx, markedBash(template, "PLAN_PUBLISH"), {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
        });
        expect(result.status).toBe(1);
        expect(result.stdout).toContain("PLAN: EMPTY_DRAFT");
        expect(existsSync(planFile)).toBe(false);
        expect(locate(fx, dirname(planFile))).toBe("NO_PLAN");
    });

    test("an interrupted draft is hidden until the production publish step", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const generated = readFileSync(GENERATED, "utf8");
        const prepare = markedBash(template, "PLAN_PREPARE_WRITE");
        const publish = markedBash(template, "PLAN_PUBLISH");
        expect(markedBash(generated, "PLAN_PREPARE_WRITE")).toBe(prepare);
        expect(markedBash(generated, "PLAN_PUBLISH")).toBe(publish);

        const fx = fixture();
        const preparedResult = runBlock(fx, prepare);
        expect(preparedResult.status, preparedResult.stderr).toBe(0);
        const prepared = values(preparedResult.stdout);
        const planFile = prepared["PLAN_FILE"]!;
        const planTemp = prepared["PLAN_TEMP"]!;
        expect(planTemp).toBe(`${planFile}.partial`);
        expect(prepared).not.toHaveProperty("PLAN_LOCK");
        expect(existsSync(`${planFile}.lock`)).toBe(false);
        expect(existsSync(planFile)).toBe(false);

        const interrupted = "## Problem Statement\nwrite stopped here";
        writeFileSync(planTemp, interrupted);
        expect(locate(fx, dirname(planFile))).toBe("NO_PLAN");

        const published = runBlock(fx, publish, {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
        });
        expect(published.status, published.stderr).toBe(0);
        expect(existsSync(planTemp)).toBe(false);
        expect(readFileSync(planFile, "utf8")).toBe(interrupted);
        expect(locate(fx, dirname(planFile))).toBe(`PLAN: ${planFile}`);

        const repeated = runBlock(fx, publish, {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
        });
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toContain(`PLAN_PUBLISHED=${planFile}`);
        expect(readFileSync(planFile, "utf8")).toBe(interrupted);
    });
    test("a failed production rename preserves the staged plan", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const fx = fixture();
        const prepared = values(runBlock(
            fx,
            markedBash(template, "PLAN_PREPARE_WRITE"),
        ).stdout);
        const planFile = prepared["PLAN_FILE"]!;
        const planTemp = prepared["PLAN_TEMP"]!;
        const body = "## Problem Statement\nrename must finish before publication\n";
        writeFileSync(planTemp, body);
        const failure = failingMv(fx);

        const result = runBlock(fx, markedBash(template, "PLAN_PUBLISH"), {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
            ...failure.env,
        });
        expect(readFileSync(failure.trace, "utf8")).toBe(`--\n${planTemp}\n${planFile}\n`);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain("PLAN: PUBLISH_FAILED");
        expect(result.stdout).not.toContain("PLAN_PUBLISHED=");
        expect(existsSync(planFile)).toBe(false);
        expect(readFileSync(planTemp, "utf8")).toBe(body);
        expect(existsSync(`${planFile}.lock`)).toBe(false);
    });

    test("a final-path collision leaves both the staged draft and existing plan unchanged", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const fx = fixture();
        const prepared = values(runBlock(
            fx,
            markedBash(template, "PLAN_PREPARE_WRITE"),
        ).stdout);
        const planFile = prepared["PLAN_FILE"]!;
        const planTemp = prepared["PLAN_TEMP"]!;
        const body = "## Problem Statement\nnew staged requirement\n";
        const existing = "## Problem Statement\nexisting requirement\n";
        writeFileSync(planTemp, body);
        writeFileSync(planFile, existing);

        const result = runBlock(fx, markedBash(template, "PLAN_PUBLISH"), {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
        });
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain("PLAN: PUBLISH_STATE_INVALID");
        expect(result.stdout).not.toContain("PLAN_PUBLISHED=");
        expect(readFileSync(planFile, "utf8")).toBe(existing);
        expect(readFileSync(planTemp, "utf8")).toBe(body);
        expect(existsSync(`${planFile}.lock`)).toBe(false);
    });

});
