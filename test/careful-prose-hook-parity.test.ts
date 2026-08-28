/**
 * @fileoverview 验证 Careful 散文承诺与真实 Hook 决策一致
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts/claude/hooks/careful-hook.ts");

/**
 * 将一条命令送入真实 Careful Hook
 * @param command Bash 命令
 * @returns Hook 决策和原因
 */
function ask(command: string): {decision: string; reason: string} {
    const state = mkdtempSync(join(tmpdir(), "parax-careful-parity-"));
    const env = {...process.env, PARAX_STATE_ROOT: state};
    const sessionId = "careful-prose-parity";
    try {
        // 先通过真实 Skill 事件激活同一会话
        const activation = Bun.spawnSync(["bun", HOOK], {
            stdin: Buffer.from(JSON.stringify({
                session_id: sessionId,
                hook_event_name: "PreToolUse",
                tool_name: "Skill",
                tool_input: {skill: "parax:careful"},
            })),
            stdout: "pipe",
            stderr: "pipe",
            env,
        });
        if (activation.exitCode !== 0) {
            return {decision: "activation failed", reason: ""};
        }
        const processResult = Bun.spawnSync(["bun", HOOK], {
            stdin: Buffer.from(JSON.stringify({
                session_id: sessionId,
                hook_event_name: "PreToolUse",
                tool_name: "Bash",
                tool_input: {command},
            })),
            stdout: "pipe",
            stderr: "pipe",
            env,
        });
        const output = new TextDecoder().decode(processResult.stdout).trim();
        if (output === "") {
            return {decision: "", reason: ""};
        }
        try {
            const parsed = JSON.parse(output) as {
                hookSpecificOutput?: {
                    permissionDecision?: string;
                    permissionDecisionReason?: string;
                };
            };
            return {
                decision: parsed.hookSpecificOutput?.permissionDecision ?? "",
                reason: parsed.hookSpecificOutput?.permissionDecisionReason ?? "",
            };
        } catch {
            return {decision: `unparseable: ${output.slice(0, 80)}`, reason: ""};
        }
    } finally {
        rmSync(state, {recursive: true, force: true});
    }
}

// 散文保护表及每行对应的真实命令样例
const PROMISED: ReadonlyArray<{row: string; samples: readonly string[]}> = [
    {row: "rm -rf", samples: ["rm -rf /var/data", "rm -r /var/data", "rm --recursive /var/data"]},
    {row: "DROP TABLE", samples: ["DROP TABLE users;", "DROP DATABASE app;", "TRUNCATE orders;"]},
    {row: "git push --force", samples: ["git push --force origin main", "git push -f origin main"]},
    {row: "git reset --hard", samples: ["git reset --hard HEAD~3"]},
    {row: "git checkout .", samples: ["git checkout .", "git restore ."]},
    {row: "kubectl delete", samples: ["kubectl delete pod app"]},
    {row: "docker rm -f", samples: ["docker rm -f box", "docker system prune -a", "docker rmi -f img"]},
];

describe("every prose promise is enforced by the Hook", () => {
    test("registered rows match the prose table row count", () => {
        const rows = readFileSync(join(ROOT, "skills/careful/SKILL.md"), "utf8")
            .split("\n")
            .filter((line) => /^\| `/.test(line));
        expect(
            rows.length,
            `Prose has ${rows.length} rows but tests register ${PROMISED.length}`,
        ).toBe(PROMISED.length);
    });

    for (const {row, samples} of PROMISED) {
        test(`${row} commands are blocked by the Hook`, () => {
            for (const command of samples) {
                const result = ask(command);
                expect(result.decision, `Prose protects ${row} but Hook allowed: ${command}`)
                    .toBe("ask");
                expect(result.reason, `Hook reason omitted the blocked command: ${command}`)
                    .toContain(command);
            }
        });
    }
});

describe("prose documents every extra Hook protection", () => {
    const extra: ReadonlyArray<{command: string; prose: string}> = [
        {command: "DROP SCHEMA public;", prose: "DROP SCHEMA"},
        {command: "docker container rm box", prose: "docker container rm"},
        {command: "docker volume rm vol", prose: "docker volume rm"},
        {command: "docker network rm net", prose: "docker network rm"},
        {command: "rm --force /var/data", prose: "rm --force"},
    ];

    for (const {command, prose: expectedProse} of extra) {
        test(`prose documents the Hook block for ${command}`, () => {
            expect(ask(command).decision, `Hook no longer blocks: ${command}`).toBe("ask");
            const prose = readFileSync(join(ROOT, "skills/careful/SKILL.md"), "utf8");
            expect(prose, `Hook blocks a command missing from prose: ${expectedProse}`)
                .toContain(expectedProse);
        });
    }
});

describe("safe commands are not blocked", () => {
    test("allows rm -rf for whitelisted targets", () => {
        for (const command of ["rm -rf node_modules", "rm -rf dist", "rm -rf .next"]) {
            expect(ask(command).decision, `Whitelisted target was blocked: ${command}`)
                .not.toBe("ask");
        }
    });

    test("allows force-with-lease", () => {
        expect(ask("git push --force-with-lease origin feature").decision).not.toBe("ask");
    });

    test("allows ordinary commands", () => {
        for (const command of ["ls -la", "git status", "npm test"]) {
            expect(ask(command).decision, `Ordinary command was blocked: ${command}`)
                .not.toBe("ask");
        }
    });
});
