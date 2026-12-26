/**
 * @fileoverview 对照 Careful 的八类公开风险与实际权限结果
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hooks/claude/careful-hook.ts");

// 公开表格的顺序及对应命令
const PROMISED = [
    {row: "Recursive `rm -r`", command: "rm /var/data --recursive", reason: "recursive delete"},
    {row: "`DROP TABLE`", command: 'mysql -e "drop database app"', reason: "SQL DROP"},
    {row: "`TRUNCATE`", command: 'psql -c "truncate orders"', reason: "SQL TRUNCATE"},
    {row: "`git push`", command: "git push --force-with-lease origin feature", reason: "force-push"},
    {row: "`git reset --hard`", command: "git reset --hard HEAD~1", reason: "uncommitted"},
    {row: "`git checkout .`", command: "git restore .", reason: "uncommitted"},
    {row: "`kubectl delete`", command: "kubectl delete pod app", reason: "cluster"},
    {row: "`docker rm -f`", command: "docker system prune -a", reason: "Docker"},
];

/**
 * 在隔离环境中读取命令的实际权限决定
 * @param command 待检查命令
 */
function decision(command: string): {permissionDecision: string; permissionDecisionReason: string} {
    const state = mkdtempSync(join(tmpdir(), "parax-careful-parity-"));
    try {
        const result = Bun.spawnSync([process.execPath, HOOK], {
            cwd: state,
            stdin: Buffer.from(JSON.stringify({tool_input: {command}, cwd: state})),
            stdout: "pipe",
            stderr: "pipe",
            env: {...process.env, HOME: state, TMPDIR: state, PARAX_STATE_ROOT: join(state, ".parax")},
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        return JSON.parse(result.stdout.toString()).hookSpecificOutput;
    } finally {
        rmSync(state, {recursive: true, force: true});
    }
}

describe("Careful documented MEDIUM families", () => {
    test("documents exactly eight families in their matching order", () => {
        const prose = readFileSync(join(ROOT, "skills/careful/SKILL.md"), "utf8");
        const table = prose.split("| Pattern | Risk |\n")[1]!.split("\n\n")[0]!;
        const rows = table.split("\n").filter((line) => line.startsWith("| "));
        expect(rows).toHaveLength(PROMISED.length);
        for (const flag of ["-fu", "-uf", "&>", "&>>"]) {
            expect(prose.split("### HIGH")[1]!.split("### Safe cleanup")[0]).toContain(`\`${flag}\``);
        }
        expect(rows[5]).toContain("`git checkout -- .`");
        for (const flag of ["-fv", "-vf", "-f=1", "--force", "--force=1", "--force=true"]) {
            expect(rows[7]).toContain(`\`${flag}\``);
        }
        for (const [index, item] of PROMISED.entries()) {
            expect(rows[index]).toContain(item.row);
        }
    });

    test.each([
        ["git push -fu origin topic", "force-push"],
        ["git push -uf origin topic", "force-push"],
        ["git checkout -- .", "uncommitted"],
        ["docker rm -f=1 box", "Docker"],
        ['docker rm -f="1" box', "Docker"],
        ["docker rm -fv box", "Docker"],
        ["docker rm -vf box", "Docker"],
        ["docker rm --force box", "Docker"],
        ["docker rm --force=1 box", "Docker"],
        ["docker rm --force=true box", "Docker"],
    ])("asks for the equivalent command %s", (command, reason) => {
        const result = decision(command);
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain(reason);
        expect(result.permissionDecisionReason).toContain(command);
    });

    for (const {row, command, reason} of PROMISED) {
        test(`enforces the documented ${row} family`, () => {
            const result = decision(command);
            expect(result.permissionDecision).toBe("ask");
            expect(result.permissionDecisionReason).toContain(reason);
            expect(result.permissionDecisionReason).toContain(command);
        });
    }
});
