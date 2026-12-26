/**
 * @fileoverview 验证 Codex 会话指针的生产、读取和损坏清理
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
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
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-agent.ts");

let home = "";
let repo = UNINITIALIZED_DIR;
let fakeBin = "";
let codexHome = "";

/**
 * 在隔离仓库中执行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
}

/**
 * 安装可预测的 Codex 测试替身
 */
function installFakeCodex(): void {
    const fake = join(fakeBin, "codex");
    writeFileSync(fake, `#!/usr/bin/env bun
if (process.argv[2] === "--version") {
    console.log("codex-cli 1.0.0");
    process.exit(0);
}
const session = process.env.FAKE_SESSION_ID;
console.log(JSON.stringify({type: "thread.started", thread_id: session}));
console.log(JSON.stringify({type: "item.completed", item: {type: "agent_message", text: "Recommendation: continue because the fixture is valid"}}));
console.log(JSON.stringify({type: "turn.completed", usage: {input_tokens: 4, cached_input_tokens: 0, output_tokens: 8, reasoning_output_tokens: 0}}));
`);
    chmodSync(fake, 0o755);
}

/**
 * 运行 Codex 适配器
 * @param sessionId 测试会话编号
 * @param save 是否保存会话指针
 * @returns 适配器 JSON 输出
 */
function runAdapter(sessionId: string, save: boolean): Record<string, unknown> {
    const result = spawnSync("bun", [CLI, "--host", "claude", "--agent", "codex", "run", "consult", "low"], {
        cwd: repo,
        input: "fixture prompt",
        encoding: "utf8",
        env: {
            ...process.env,
            HOME: home, TMPDIR: home,
            PARAX_STATE_ROOT: join(home, ".parax"),
            CODEX_HOME: codexHome,
            PATH: `${fakeBin}${delimiter}${process.env["PATH"] ?? ""}`,
            REPO_ROOT: repo,
            PARAX_CODEX_EXPLICIT: "1",
            CODEX_SAVE_SESSION: save ? "1" : "0",
            FAKE_SESSION_ID: sessionId,
        },
    });
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

/**
 * 返回当前项目的会话指针路径
 * @returns 会话指针路径
 */
function sessionFile(): string {
    return join(home, ".parax", "projects", "acme-widget", "codex-session.json");
}

/**
 * 提取生成 Skill 中的会话读取脚本
 * @returns Bash 脚本
 */
function sessionReaderBash(): string {
    const skill = readFileSync(join(claudeProductRoot(), "skills/codex/sections/consult-mode.md"), "utf8");
    const block = [...skill.matchAll(/```bash\n([\s\S]*?)\n```/g)]
        .map((match) => match[1]!)
        .find((body) => body.includes("REVIEW_AGENT") && body.includes("parax-slug.ts"));
    if (!block) {
        throw new Error("Cannot extract the Codex session continuity reader");
    }
    return block.replaceAll("${PARAX_ROOT}", ROOT);
}

/**
 * 通过生成 Skill 读取会话指针
 * @param extra 读取指针时使用的环境变量
 * @returns 子进程结果
 */
function readThroughSkill(extra: NodeJS.ProcessEnv = {}): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-c", sessionReaderBash()], {
        cwd: repo,
        encoding: "utf8",
        env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(home, ".parax"), CODEX_SAVE_SESSION: "1", REVIEW_AGENT: "codex", ...extra},
    });
    return {status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-codex-session-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-codex-session-repo-"));
    fakeBin = join(home, "bin");
    codexHome = join(home, ".codex");
    mkdirSync(fakeBin, {recursive: true});
    mkdirSync(codexHome, {recursive: true});
    writeFileSync(join(codexHome, "auth.json"), "{}\n");
    installFakeCodex();

    git("init", "-q", "-b", "feature/session");
    git("config", "user.name", "parax test");
    git("config", "user.email", "parax@test.invalid");
    git("remote", "add", "origin", "https://example.com/acme/widget.git");
    git("commit", "-q", "--allow-empty", "-m", "seed");
});

afterEach(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("codex-session.json production and consumption", () => {
    test("writes three project-scoped fields that the Skill reads back", () => {
        const id = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
        const output = runAdapter(id, true);
        expect(output["session_saved"]).toBe(true);
        expect(existsSync(sessionFile())).toBe(true);

        const record = JSON.parse(readFileSync(sessionFile(), "utf8")) as Record<string, unknown>;
        expect(record["session_id"]).toBe(id);
        expect(record["branch"]).toBe("feature/session");
        expect(typeof record["saved_at"]).toBe("string");
        expect(Number.isNaN(Date.parse(String(record["saved_at"])))).toBe(false);
        expect(Object.keys(record).sort()).toEqual(["branch", "saved_at", "session_id"]);

        const read = readThroughSkill();
        expect(read.status, read.stderr).toBe(0);
        expect(JSON.parse(read.stdout)).toEqual(record);
    });

    test("does not overwrite the active pointer when pipeline saving is disabled", () => {
        const first = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
        const pipeline = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90d";
        runAdapter(first, true);
        const before = readFileSync(sessionFile(), "utf8");
        expect(runAdapter(pipeline, false)["session_saved"]).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });

    test("removes truncated, incomplete, or invalid pointers before resume", () => {
        const id = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
        const date = "2026-08-15T00:00:00.000Z";
        mkdirSync(join(sessionFile(), ".."), {recursive: true});
        for (const invalid of [
            '{"session_id":',
            `${JSON.stringify({session_id: id})}\n`,
            `${JSON.stringify({session_id: "not-a-uuid", branch: "main", saved_at: date})}\n`,
            `${JSON.stringify({session_id: id, branch: "", saved_at: date})}\n`,
            `${JSON.stringify({session_id: id, branch: "main", saved_at: "not-a-date"})}\n`,
        ]) {
            writeFileSync(sessionFile(), invalid);
            const read = readThroughSkill();
            expect(read.status, read.stderr).toBe(0);
            expect(read.stdout.trim()).toBe("CORRUPT_SESSION");
            expect(existsSync(sessionFile()), "Corrupt pointer was not removed").toBe(false);
        }
    });
});


describe("Codex pointer read failures", () => {
    test("an unreadable pointer is preserved instead of treated as corrupt", () => {
        mkdirSync(sessionFile(), {recursive: true});
        const read = readThroughSkill();
        expect(read.status).not.toBe(0);
        expect(read.stdout).not.toContain("CORRUPT_SESSION");
        expect(existsSync(sessionFile())).toBe(true);
    });

    test.each(["read", "cleanup"])("an authorized fresh consultation continues after pointer %s failure without saving", (failure) => {
        const parent = join(sessionFile(), "..");
        mkdirSync(parent, {recursive: true});
        if (failure === "read") {
            mkdirSync(sessionFile());
        } else {
            writeFileSync(sessionFile(), "{");
            chmodSync(parent, 0o500);
        }
        try {
            const read = readThroughSkill();
            expect(read.status).not.toBe(0);
            expect(read.stderr).not.toBe("");
            expect(existsSync(sessionFile())).toBe(true);
            const text = readFileSync(join(claudeProductRoot(), "skills/codex/sections/consult-mode.md"), "utf8");
            const command = [...text.matchAll(/```bash\n([\s\S]*?)\n```/g)]
                .map((match) => match[1]!).find((body) => body.includes('--host claude consult --agent "${REVIEW_AGENT:?set the preflight agent}" "${effort[@]}"'));
            expect(command).toBeDefined();
            const prompt = join(home, "prompt.txt");
            const output = join(home, "result.json");
            writeFileSync(prompt, "An explicitly authorized new consultation with complete input.");
            const result = spawnSync("bash", ["-c", command!], {
                cwd: repo, encoding: "utf8",
                env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(home, ".parax"),
                    CODEX_HOME: codexHome, PARAX_ROOT: ROOT, REPO_ROOT: repo,
                    PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
                    CODEX_API_KEY: "", OPENAI_API_KEY: "", REVIEW_AGENT: "codex", CODEX_EFFORT: "",
                    CODEX_SAVE_SESSION: "0", PROMPT_FILE: prompt, RESULT_FILE: output,
                    FAKE_SESSION_ID: "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90d"},
            });
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(readFileSync(output, "utf8"))).toMatchObject({status: "ok", session_saved: false});
            expect(result.stderr).not.toContain("consult session not saved");
            expect(existsSync(sessionFile())).toBe(true);
            if (failure === "cleanup") {
                expect(readFileSync(sessionFile(), "utf8")).toBe("{");
            }
        } finally {
            chmodSync(parent, 0o700);
        }
    });

    test("a missing pointer does not create a conversation record", () => {
        const read = readThroughSkill();
        expect(read.status, read.stderr).toBe(0);
        expect(read.stdout.trim()).toBe("NO_SESSION");
        expect(existsSync(sessionFile())).toBe(false);
    });

    test("extra fields and RFC 3339 offsets preserve a usable pointer", () => {
        mkdirSync(join(sessionFile(), ".."), {recursive: true});
        const record = {session_id: "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c", branch: "main", saved_at: "2026-08-15T00:00:00.000Z"};
        for (const value of [{...record, extra: true}, {...record, saved_at: "2026-08-15T00:00:00+00:00"}]) {
            writeFileSync(sessionFile(), JSON.stringify(value));
            const read = readThroughSkill();
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout)).toEqual(value);
            expect(JSON.parse(readFileSync(sessionFile(), "utf8"))).toEqual(value);
        }
    });
});


test("read-only consultation retains a corrupt pointer", () => {
    mkdirSync(join(sessionFile(), ".."), {recursive: true});
    writeFileSync(sessionFile(), "{");
    const result = readThroughSkill({CODEX_SAVE_SESSION: "0", SLUG: "acme-widget"});
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("CORRUPT_SESSION_RETAINED");
    expect(readFileSync(sessionFile(), "utf8")).toBe("{");
    expect(existsSync(join(home, ".parax/tmp"))).toBe(false);
});
