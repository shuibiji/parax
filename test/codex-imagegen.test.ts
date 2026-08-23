// Tier: gate · Cost: free · Method: fake Codex NDJSON plus real adapter subprocess.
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
import {delimiter, join} from "node:path";

import {
    CODEX_SUBCOMMANDS,
    parseCodexArgv,
    parseCodexImagegenOutput,
} from "../bin/parax-codex.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-codex.ts");
const TINY_PNG_BASE64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=";
const dirs: string[] = [];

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

function completedMessage(text: string): string {
    return JSON.stringify({
        type: "item.completed",
        item: {id: "item-final", type: "agent_message", text},
    });
}

function writeFakeCodex(fx: ReturnType<typeof fixture>, finalMessages: string[]): void {
    const path = join(fx.binDir, "codex");
    writeFileSync(path, `#!/usr/bin/env bun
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
mkdirSync(process.env.FAKE_IMAGE_OUTPUT_DIR, {recursive: true});
writeFileSync(process.env.FAKE_IMAGE_PATH, Buffer.from(${JSON.stringify(TINY_PNG_BASE64)}, "base64"));
process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"11111111-1111-4111-8111-111111111111"}) + "\\n");
for (const text of ${JSON.stringify(finalMessages)}) {
  process.stdout.write(JSON.stringify({type:"item.completed",item:{id:"item-final",type:"agent_message",text}}) + "\\n");
}
process.stdout.write(JSON.stringify({type:"turn.completed",usage:{input_tokens:1,cached_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}) + "\\n");
`);
    chmodSync(path, 0o755);
}

function runCli(
    fx: ReturnType<typeof fixture>,
    extraEnv: Record<string, string> = {},
): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bun", CLI, "imagegen", fx.outputDir], {
        cwd: fx.root,
        stdin: Buffer.from("Generate one checkout mockup."),
        stdout: "pipe",
        stderr: "pipe",
        env: {
            ...process.env,
            PATH: `${fx.binDir}${delimiter}${process.env.PATH ?? ""}`,
            HOME: fx.root,
            CODEX_HOME: fx.codexHome,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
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
    for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true});
});

describe("Codex imagegen adapter", () => {
    test("registers an output-directory imagegen subcommand", () => {
        expect(CODEX_SUBCOMMANDS).toContain("imagegen");
        expect(parseCodexArgv(["imagegen", "/tmp/design-run"])).toEqual({
            ok: true,
            value: {cmd: "imagegen", outputDir: "/tmp/design-run", ignoredArgs: []},
        });
        expect(parseCodexArgv(["imagegen"])).toMatchObject({ok: false});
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
        mkdirSync(join(fx.root, ".parax"), {recursive: true});
        writeFileSync(join(fx.root, ".parax", "config.json"), '{"codex_reviews":"disabled"}\n');

        const result = runCli(fx);
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            status: "ok",
            image_path: fx.imagePath,
        });
        const call = JSON.parse(readFileSync(fx.callLog, "utf8"));
        expect(call.argv).toContain("exec");
        expect(call.argv).toContain("workspace-write");
        expect(call.argv).toContain("--json");
        expect(call.argv.join(" ")).not.toMatch(/model=|model_provider|gpt-image|gpt-\d/i);
        expect(call.auth).toEqual({codex: null, openai: null});
        expect(call.prompt).toContain("$imagegen");
        expect(call.prompt).toContain(`PARAX_IMAGE_SAVED=<absolute-path-inside-${fx.outputDir}>`);
        expect(call.prompt).toContain(fx.outputDir);
    });

    test("maps OPENAI_API_KEY into the imagegen Codex child", () => {
        const fx = fixture();
        writeFakeCodex(fx, [`PARAX_IMAGE_SAVED=${fx.imagePath}`]);

        const result = runCli(fx, {OPENAI_API_KEY: "openai-key"});
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
        const call = JSON.parse(readFileSync(fx.callLog, "utf8"));
        expect(call.auth).toEqual({codex: "openai-key", openai: null});
    });

    test("does not fall back to the newest file when Codex omits the marker", () => {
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
