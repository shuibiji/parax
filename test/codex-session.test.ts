/**
 * @fileoverview Codex session-pointer writer/reader round-trip and corrupt-pointer handling.
 *
 * Tier: gate · Cost: free · Method: fake Codex subprocess plus extracted generated-skill bash.
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-codex.ts");

let home = "";
let repo = UNINITIALIZED_DIR;
let fakeBin = "";
let codexHome = "";

function git(...args: string[]): string {
    const result = spawnSync("git", args, {cwd: repo, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
}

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

function runAdapter(sessionId: string, save: boolean): Record<string, unknown> {
    const result = spawnSync("bun", [CLI, "run", "consult", "low"], {
        cwd: repo,
        input: "fixture prompt",
        encoding: "utf8",
        env: {
            ...process.env,
            HOME: home,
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

function sessionFile(): string {
    return join(home, ".parax", "projects", "acme-widget", "codex-session.json");
}

function sessionReaderBash(): string {
    const skill = readFileSync(join(ROOT, "skills", "codex", "SKILL.md"), "utf8");
    const block = [...skill.matchAll(/```bash\n([\s\S]*?)\n```/g)]
        .map((match) => match[1]!)
        .find((body) => body.includes("codex-session.json") && body.includes("parax-slug.ts"));
    if (!block) { throw new Error("codex/SKILL.md 里抽不到 session continuity 读取段"); }
    return block.replaceAll("${PARAX_ROOT}", ROOT);
}

function readThroughSkill(): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-c", sessionReaderBash()], {
        cwd: repo,
        encoding: "utf8",
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")},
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
    for (const dir of [home, repo]) { rmSync(dir, {recursive: true, force: true}); }
});

describe("codex-session.json 生产与消费", () => {
    test("适配器按项目路径写固定三字段，skill 读取的是同一份", () => {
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

    test("流水线未开保存开关时不覆盖用户正在续聊的指针", () => {
        const first = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
        const pipeline = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90d";
        runAdapter(first, true);
        const before = readFileSync(sessionFile(), "utf8");

        expect(runAdapter(pipeline, false)["session_saved"]).toBe(false);
        expect(readFileSync(sessionFile(), "utf8")).toBe(before);
    });

    test("截断、字段残缺或字段无效的指针被识别并清掉，不交给 resume", () => {
        const id = "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c";
        const date = "2026-08-15T00:00:00.000Z";
        mkdirSync(join(sessionFile(), ".."), {recursive: true});
        for (const bad of [
            '{"session_id":',
            `${JSON.stringify({session_id: id})}\n`,
            `${JSON.stringify({session_id: "not-a-uuid", branch: "main", saved_at: date})}\n`,
            `${JSON.stringify({session_id: id, branch: "", saved_at: date})}\n`,
            `${JSON.stringify({session_id: id, branch: "main", saved_at: "not-a-date"})}\n`,
        ]) {
            writeFileSync(sessionFile(), bad);
            const read = readThroughSkill();
            expect(read.status, read.stderr).toBe(0);
            expect(read.stdout.trim()).toBe("CORRUPT_SESSION");
            expect(existsSync(sessionFile()), "坏指针没清掉，下次还会重复失败").toBe(false);
        }
    });
});
