/**
 * @fileoverview 验证计划草稿在原子发布前保持不可发现
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan", "sections", "plan-writing.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan", "sections", "plan-writing.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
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
 * 运行计划产物 CLI
 * @param fx 隔离夹具
 * @param args CLI 参数
 * @returns 命令结果
 */
function runPlanCli(
    fx: {root: string; home: string},
    ...args: string[]
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bun", [PLAN_CLI, ...args], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.home, PARAX_ROOT: ROOT},
    });
    return {status: result.status, stdout: result.stdout, stderr: result.stderr};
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
    test("delegates canonical path allocation and durable publication to the production CLI", () => {
        for (const source of [TEMPLATE, GENERATED]) {
            const text = readFileSync(source, "utf8");
            const prepare = markedBash(text, "PLAN_PREPARE_WRITE");
            const publish = markedBash(text, "PLAN_PUBLISH");
            expect(prepare).toContain("parax-plan-artifact.ts new-prepare");
            expect(prepare).not.toContain("date +");
            expect(prepare).not.toContain("plan_file=");
            expect(text).toContain(
                "`{USER}-{ORIGIN_BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md`",
            );
            expect(publish).toContain(
                "parax-plan-artifact.ts new-publish \"$PLAN_FILE\" \"$PLAN_TEMP\"",
            );
            expect(text).toContain("plan-base-replace-staged");
            expect(text).toContain("PLAN_BASE_INPUT");
            expect(text).not.toContain("Write the complete draft with the Write tool");
            expect(publish).not.toContain("mv --");
            expect(publish).not.toContain("grep -q");
        }
    });

    test("delegates revision snapshots and stale-write protection to the production CLI", () => {
        for (const source of [TEMPLATE, GENERATED]) {
            const text = readFileSync(source, "utf8");
            const prepare = markedBash(text, "PLAN_PREPARE_REVISION");
            const publish = markedBash(text, "PLAN_REVISION_PUBLISH");
            expect(prepare).toContain(
                "parax-plan-artifact.ts revision-prepare \"$PLAN_FILE\"",
            );
            expect(prepare).not.toContain("date +");
            expect(publish).toContain(
                "parax-plan-artifact.ts plan-replace \"$PLAN_FILE\" \"$PLAN_TEMP\" \"$PLAN_BASE\"",
            );
        }
    });

    test("rejection and abandonment remove the complete revision staging pair", () => {
        for (const source of [TEMPLATE, GENERATED]) {
            const text = readFileSync(source, "utf8").replace(/\s+/g, " ");
            expect(text).toContain(
                "Reject** → remove `$PLAN_BASE_INPUT`, `$PLAN_TEMP`, and, in revise mode, its matching `$PLAN_BASE`",
            );
            expect(text).toContain(
                "user walks away** → apply the same staging cleanup as Reject",
            );
            expect(text).toContain("plan byte-identical");
        }
    });

    test("rejects new Plan allocation from a detached HEAD", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const fx = fixture();
        const detached = spawnSync("git", ["checkout", "--detach", "-q"], {
            cwd: fx.root,
            encoding: "utf8",
            timeout: 10_000,
        });
        expect(detached.status, detached.stderr).toBe(0);

        const result = runBlock(fx, markedBash(template, "PLAN_PREPARE_WRITE"));
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PLAN: DETACHED_HEAD");
        const planDir = join(fx.home, ".parax", "projects", basename(fx.root));
        const files = existsSync(planDir) ? readdirSync(planDir) : [];
        expect(files.filter((file) => file.endsWith(".partial"))).toEqual([]);
    });

    test("distinguishes durable path validation from staged content validation", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const fx = fixture();
        const prepared = values(runBlock(
            fx,
            markedBash(template, "PLAN_PREPARE_WRITE"),
        ).stdout);
        const planFile = prepared["PLAN_FILE"]!;
        const planTemp = prepared["PLAN_TEMP"]!;
        const baseInput = join(fx.root, "plan-base.json");
        const content = "# Plan\n\n## Problem Statement\n\nValidate the durable path.\n";
        writeFileSync(baseInput, `${JSON.stringify({
            continues: null,
            restorePoint: null,
            gate: null,
            sections: {
                problemStatement: "Validate the durable path.",
                motivation: null,
                constraints: null,
                narrowestWedge: null,
                nonGoals: null,
                premises: null,
                recommendedApproach: null,
                risksAndDrawbacks: null,
                dependencies: null,
                openQuestions: null,
            },
            independentReviewEvidence: null,
        })}\n`);
        expect(runPlanCli(fx, "plan-base-replace-staged", planTemp, baseInput)).toEqual({
            status: 0,
            stdout: "PLAN_BASE_REPLACED\n",
            stderr: "",
        });
        const published = runBlock(fx, markedBash(template, "PLAN_PUBLISH"), {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
        });
        expect(published.status, published.stderr).toBe(0);
        expect(runPlanCli(fx, "check-durable", planFile).status).toBe(0);
        expect(runPlanCli(fx, "read-durable", planFile)).toEqual({
            status: 0,
            stdout: content,
            stderr: "",
        });

        const outside = join(fx.root, basename(planFile));
        writeFileSync(outside, content);
        expect(runPlanCli(fx, "check", outside).status).toBe(0);
        const rejected = runPlanCli(fx, "check-durable", outside);
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain("PLAN: INVALID_PLAN_PATH");
        const rejectedRead = runPlanCli(fx, "read-durable", outside);
        expect(rejectedRead.status).toBe(2);
        expect(rejectedRead.stderr).toContain("PLAN: INVALID_PLAN_PATH");
    });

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
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("Plan artifact cannot be empty");
        expect(existsSync(planFile)).toBe(false);
        expect(readFileSync(planTemp, "utf8")).toBe("   \n");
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

        const interrupted = "# Plan\n\n## Problem Statement\nWrite stopped here.\n";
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
    test("concurrent preparation reserves distinct hidden paths", async () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const prepare = markedBash(template, "PLAN_PREPARE_WRITE");
        const fx = fixture();
        const children = Array.from({length: 5}, () => Bun.spawn([
            "bash",
            "-u",
            "-o",
            "pipefail",
            "-c",
            prepare,
        ], {
            cwd: fx.root,
            env: {...process.env, HOME: fx.home, PARAX_ROOT: ROOT},
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            status: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));
        expect(results.map(({status, stderr}) => ({status, stderr}))).toEqual(
            Array.from({length: 5}, () => ({status: 0, stderr: ""})),
        );

        const prepared = results.map((result) => values(result.stdout));
        const planFiles = prepared.map((result) => result["PLAN_FILE"]!);
        const planTemps = prepared.map((result) => result["PLAN_TEMP"]!);
        expect(new Set(planFiles).size).toBe(5);
        expect(new Set(planTemps).size).toBe(5);
        for (const [index, planFile] of planFiles.entries()) {
            expect(dirname(planFile)).toBe(
                join(fx.home, ".parax", "projects", basename(fx.root)),
            );
            expect(planFile).toMatch(/-plan-\d{8}-\d{6}\.md$/);
            expect(planTemps[index]).toBe(`${planFile}.partial`);
            expect(existsSync(planFile)).toBe(false);
            expect(readFileSync(planTemps[index]!, "utf8")).toBe("# Plan\n");
        }
        expect(locate(fx, dirname(planFiles[0]!))).toBe("NO_PLAN");
        expect(existsSync(join(dirname(planFiles[0]!), ".parax-plan-create.lock"))).toBe(false);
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
        const body = "# Plan\n\n## Problem Statement\nNew staged requirement.\n";
        const existing = "# Plan\n\n## Problem Statement\nExisting requirement.\n";
        writeFileSync(planTemp, body);
        writeFileSync(planFile, existing);

        const result = runBlock(fx, markedBash(template, "PLAN_PUBLISH"), {
            PLAN_PUBLICATION_MODE: prepared["PLAN_PUBLICATION_MODE"]!,
            PLAN_FILE: planFile,
            PLAN_TEMP: planTemp,
        });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("PLAN: PUBLISH_STATE_INVALID");
        expect(result.stdout).not.toContain("PLAN_PUBLISHED=");
        expect(readFileSync(planFile, "utf8")).toBe(existing);
        expect(readFileSync(planTemp, "utf8")).toBe(body);
        expect(existsSync(`${planFile}.lock`)).toBe(false);
    });

});
