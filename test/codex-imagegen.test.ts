/**
 * @fileoverview 验证 Codex 图像生成适配器的参数、标记和凭据映射
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, join} from "node:path";

import {parseCodexImagegenOutput} from "../bin/parax-codex.ts";
import {parseDesignArgv} from "../bin/parax-design.ts";
import {readDesignApproval, writeDesignApproval} from "../lib/design-artifact.ts";
import {generateDesignBoardHtml} from "../lib/design-board.ts";
import {createDesignDaemonRuntime} from "../lib/design-daemon.ts";
import {extractApprovedMockups, replaceApprovedMockups} from "../lib/plan-artifact.ts";
import {projectRows} from "./helpers/artifact-handoff.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG_BASE64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=";
const dirs: string[] = [];

/**
 * 创建图像生成适配器的隔离目录
 * @returns 输出、工具、凭据和调用日志路径
 */
function fixture(): {
    root: string;
    outputDir: string;
    imagePath: string;
    binDir: string;
    codexHome: string;
    callLog: string;
} {
    const root = mkdtempSync(join(tmpdir(), "parax-codex-imagegen-"));
    dirs.push(root);
    const outputDir = join(root, "output");
    const binDir = join(root, "bin");
    const codexHome = join(root, "codex-home");
    const imagePath = join(outputDir, "generated.png");
    const callLog = join(root, "codex-call.json");
    mkdirSync(outputDir, {recursive: true});
    mkdirSync(binDir, {recursive: true});
    mkdirSync(codexHome, {recursive: true});
    writeFileSync(join(codexHome, "auth.json"), "{}\n");
    return {root, outputDir, imagePath, binDir, codexHome, callLog};
}

/**
 * 构造完成的 Codex 消息事件
 * @param text 消息正文
 * @returns NDJSON 事件行
 */
function completedMessage(text: string): string {
    return JSON.stringify({
        type: "item.completed",
        item: {id: "item-final", type: "agent_message", text},
    });
}

/**
 * 写入生成图片并回传指定消息的假 Codex CLI
 * @param fx 图像生成夹具
 * @param finalMessages 最终消息正文
 */
function writeFakeCodex(fx: ReturnType<typeof fixture>, finalMessages: string[]): void {
    const path = join(fx.binDir, "codex");
    writeFileSync(path, `#!/usr/bin/env bun
/**
 * @fileoverview 模拟图片生成事件并记录测试调用
 */
import {mkdirSync, writeFileSync} from "node:fs";
const argv = process.argv.slice(2);
if (argv[0] === "--version") {
  process.stdout.write("codex-cli 1.0.0\\n");
  process.exit(0);
}
const prompt = await Bun.stdin.text();
writeFileSync(process.env.FAKE_CODEX_CALL_LOG, JSON.stringify({
  argv,
  prompt,
  auth: {
    codex: process.env.CODEX_API_KEY ?? null,
    openai: process.env.OPENAI_API_KEY ?? null,
  },
}, null, 2));
if (process.env.FAKE_CODEX_EXIT) {
  process.stderr.write("Image tool unavailable\\n");
  process.exit(Number(process.env.FAKE_CODEX_EXIT));
}
mkdirSync(process.env.FAKE_IMAGE_OUTPUT_DIR, {recursive: true});
writeFileSync(process.env.FAKE_IMAGE_PATH, Buffer.from(process.env.FAKE_IMAGE_BYTES ?? ${JSON.stringify(TINY_PNG_BASE64)}, "base64"));
process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"11111111-1111-4111-8111-111111111111"}) + "\\n");
for (const text of ${JSON.stringify(finalMessages)}) {
  process.stdout.write(JSON.stringify({type:"item.completed",item:{id:"item-final",type:"agent_message",text}}) + "\\n");
}
process.stdout.write(JSON.stringify({type:"turn.completed",usage:{input_tokens:1,cached_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}) + "\\n");
`);
    chmodSync(path, 0o755);
}

/**
 * 运行生产图像生成子命令
 * @param fx 图像生成夹具
 * @param extraEnv 环境变量覆盖值
 * @returns 命令结果
 */
function runCli(
    fx: ReturnType<typeof fixture>,
    extraEnv: Record<string, string> = {},
): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([process.execPath, CLI, "imagegen", "--brief", "Generate one checkout mockup.", "--output", fx.imagePath], {
        cwd: fx.root,
        stdout: "pipe",
        stderr: "pipe",
        env: {
            ...process.env,
            PATH: `${fx.binDir}${delimiter}${process.env.PATH ?? ""}`,
            HOME: fx.root,
            CODEX_HOME: fx.codexHome,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.root,
            FAKE_CODEX_CALL_LOG: fx.callLog,
            FAKE_IMAGE_OUTPUT_DIR: fx.outputDir,
            FAKE_IMAGE_PATH: fx.imagePath,
            CODEX_API_KEY: "",
            OPENAI_API_KEY: "",
            ...extraEnv,
        },
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

afterEach(() => {
    for (const directory of dirs.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("Codex imagegen adapter", () => {
    test("registers imagegen with a complete brief and exact output path", () => {
        expect(parseDesignArgv(["imagegen", "--brief", "Checkout", "--output", "/designs/variant-A.png"])).toEqual({
            ok: true,
            value: {cmd: "imagegen", brief: "Checkout", output: "/designs/variant-A.png"},
        });
        expect(parseDesignArgv(["imagegen"])).toMatchObject({ok: false});
    });

    test("parses one explicit marker from the final completed agent message", () => {
        const fx = fixture();
        writeFileSync(fx.imagePath, Buffer.from(TINY_PNG_BASE64, "base64"));
        const stdout = [
            JSON.stringify({type: "thread.started", thread_id: "thread"}),
            completedMessage("Working on it."),
            completedMessage(`PARAX_IMAGE_SAVED=${fx.imagePath}`),
        ].join("\n");

        expect(parseCodexImagegenOutput(stdout, fx.outputDir)).toEqual({
            imagePath: fx.imagePath,
            malformedLines: 0,
        });
    });

    test("rejects missing, multiple, relative, outside-directory, and nonexistent markers", () => {
        const fx = fixture();
        writeFileSync(fx.imagePath, Buffer.from(TINY_PNG_BASE64, "base64"));
        const outside = join(fx.root, "outside.png");
        writeFileSync(outside, Buffer.from(TINY_PNG_BASE64, "base64"));

        expect(() => parseCodexImagegenOutput(completedMessage("done"), fx.outputDir)).toThrow(/marker|path/i);
        expect(() => parseCodexImagegenOutput([
            completedMessage(`PARAX_IMAGE_SAVED=${fx.imagePath}`),
            completedMessage(`PARAX_IMAGE_SAVED=${fx.imagePath}`),
        ].join("\n"), fx.outputDir)).toThrow(/multiple|one|unique/i);
        expect(() => parseCodexImagegenOutput(completedMessage("PARAX_IMAGE_SAVED=relative.png"), fx.outputDir)).toThrow(/absolute/i);
        expect(() => parseCodexImagegenOutput(completedMessage(`PARAX_IMAGE_SAVED=${outside}`), fx.outputDir)).toThrow(/output|outside/i);
        expect(() => parseCodexImagegenOutput(completedMessage(`PARAX_IMAGE_SAVED=${join(fx.outputDir, "missing.png")}`), fx.outputDir)).toThrow(/exist|missing/i);
    });

    test("uses the current Codex model, workspace write, and the marker contract without the review switch", () => {
        const fx = fixture();
        writeFakeCodex(fx, [`PARAX_IMAGE_SAVED=${fx.imagePath}`]);
        const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "codex_reviews", "disabled"], {
            env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
        });
        expect(set.exitCode, set.stderr.toString()).toBe(0);

        const result = runCli(fx);
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            status: "ok",
            image_path: fx.imagePath,
        });
        const call = JSON.parse(readFileSync(fx.callLog, "utf8"));
        expect(call.argv).toContain("exec");
        expect(call.argv).toContain("workspace-write");
        expect(call.argv).toContain('web_search="cached"');
        expect(call.argv).toContain("--json");
        expect(call.argv.join(" ")).not.toMatch(/model=|model_provider|gpt-image|gpt-\d/i);
        expect(call.auth).toEqual({codex: null, openai: null});
        expect(call.prompt).toContain("$imagegen");
        expect(call.prompt).toContain(`PARAX_IMAGE_SAVED=${fx.imagePath}`);
        expect(call.prompt).toContain("Generate one checkout mockup.");
        expect(call.prompt).toContain("Replace the file at that path if it already exists");
    });

    test("maps OPENAI_API_KEY into the imagegen Codex child", () => {
        const fx = fixture();
        writeFakeCodex(fx, [`PARAX_IMAGE_SAVED=${fx.imagePath}`]);

        const result = runCli(fx, {OPENAI_API_KEY: "openai-key"});
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        const call = JSON.parse(readFileSync(fx.callLog, "utf8"));
        expect(call.auth).toEqual({codex: "openai-key", openai: null});
    });

    test("replaces the requested image and validates its media bytes", () => {
        const fx = fixture();
        writeFileSync(fx.imagePath, "previous image");
        writeFakeCodex(fx, [`PARAX_IMAGE_SAVED=${fx.imagePath}`]);
        const result = runCli(fx);
        expect(result.status, result.stdout).toBe(0);
        expect(readFileSync(fx.imagePath)).toEqual(Buffer.from(TINY_PNG_BASE64, "base64"));
        const invalid = runCli(fx, {FAKE_IMAGE_BYTES: Buffer.from("not an image").toString("base64")});
        expect(invalid.status).not.toBe(0);
        expect(JSON.parse(invalid.stdout)).toMatchObject({status: "failed", image_path: null, reason: expect.stringMatching(/image media/) });
    });

    test("retains the replaced A image when B fails while old approval and hosted HTML remain", async () => {
        const fx = fixture();
        const project = join(fx.root, ".parax", "projects", "owner-repo");
        const outputDir = join(project, "designs", "checkout-20260910");
        mkdirSync(outputDir, {recursive: true});
        const previous = Buffer.from(TINY_PNG_BASE64, "base64");
        const images = ["A", "B", "C"].map((label) => {
            const path = join(outputDir, `variant-${label}.png`);
            writeFileSync(path, previous);
            return path;
        });
        const approval = writeDesignApproval(outputDir, {
            approved_variant: "A", feedback: "Keep the current hierarchy", screen: "Checkout",
        }, "main");
        const approvalJson = () => projectRows(project, `SELECT meta_json FROM parax_designs
            WHERE kind = 'approval' AND run_key = ? AND deleted_at IS NULL`, basename(outputDir))[0]!.meta_json;
        const approvedBytes = approvalJson();
        const plan = join(project, "fixture-main-plan-20260910-000000.md");
        const planBody = replaceApprovedMockups("# Plan\n\n## Problem Statement\nReview checkout states.\n", {mockups: [
            {screen: "Checkout", path: images[0]!, direction: "Calm editor", notes: "Keep the current hierarchy"},
        ]});
        writeFileSync(plan, planBody);
        const html = join(outputDir, "design-board.html");
        writeFileSync(html, generateDesignBoardHtml(images));
        const runtime = createDesignDaemonRuntime({runtimeVersion: "test-version"});
        const published = await runtime.fetch(new Request("http://127.0.0.1:43123/api/boards", {
            method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html}),
        }));
        expect(published.status).toBe(200);
        const board = await published.json() as {url: string};
        const hostedBefore = await (await runtime.fetch(new Request(board.url))).text();
        const updated = Buffer.concat([previous, Buffer.from("new A direction")]);
        const first = {...fx, outputDir, imagePath: images[0]!};
        writeFakeCodex(first, [`PARAX_IMAGE_SAVED=${first.imagePath}`]);
        const generated = runCli(first, {FAKE_IMAGE_BYTES: updated.toString("base64")});
        expect(generated.status, generated.stderr).toBe(0);
        expect(JSON.parse(generated.stdout)).toMatchObject({status: "ok", image_path: images[0]});
        const second = {...fx, outputDir, imagePath: images[1]!};
        writeFakeCodex(second, [`PARAX_IMAGE_SAVED=${second.imagePath}`]);
        const failed = runCli(second, {FAKE_CODEX_EXIT: "1"});
        expect(failed.status).not.toBe(0);
        expect(JSON.parse(failed.stdout)).toMatchObject({status: "failed", image_path: null, stderr_tail: "Image tool unavailable"});
        expect(images.map((path) => readFileSync(path))).toEqual([updated, previous, previous]);
        expect(readFileSync(plan, "utf8")).toBe(planBody);
        const retained = extractApprovedMockups(readFileSync(plan, "utf8"));
        expect(retained).toHaveLength(1);
        expect(retained[0]!.path).toBe(images[0]!);
        expect(readFileSync(retained[0]!.path)).toEqual(updated);
        expect(approvalJson()).toBe(approvedBytes);
        expect(readDesignApproval(outputDir)).toEqual(approval);
        const hostedAfter = await (await runtime.fetch(new Request(board.url))).text();
        expect(hostedAfter).toBe(hostedBefore);
        expect(hostedAfter).toContain(previous.toString("base64"));
        expect(hostedAfter).not.toContain(updated.toString("base64"));
        expect(runtime.counts()).toEqual({boards: 1, activeBoards: 1});
    });

    test("rejects a different image in the requested directory", () => {
        const fx = fixture();
        const other = join(fx.outputDir, "different.png");
        writeFakeCodex(fx, [`PARAX_IMAGE_SAVED=${other}`]);
        const result = runCli(fx, {FAKE_IMAGE_PATH: other});
        expect(result.status).not.toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({status: "failed", image_path: null, reason: expect.stringMatching(/exact requested output/) });
    });

    test("returns the actual Codex failure without an image success result", () => {
        const fx = fixture();
        writeFakeCodex(fx, [`PARAX_IMAGE_SAVED=${fx.imagePath}`]);
        const result = runCli(fx, {FAKE_CODEX_EXIT: "1"});
        expect(result.status).not.toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({status: "failed", image_path: null, stderr_tail: "Image tool unavailable", exit_code: 1});
    });

    test("rejects completion without the required image marker", () => {
        const fx = fixture();
        const decoy = join(fx.outputDir, "newest.png");
        writeFileSync(decoy, Buffer.from(TINY_PNG_BASE64, "base64"));
        writeFakeCodex(fx, ["Image generated successfully."]);

        const result = runCli(fx);
        expect(result.status).not.toBe(0);
        expect(JSON.parse(result.stdout).status).toBe("failed");
        expect(result.stdout).not.toContain(decoy);
    });
});
