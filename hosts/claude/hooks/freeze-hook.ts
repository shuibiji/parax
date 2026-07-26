/**
 * @fileoverview PreToolUse hook:freeze(写越界 deny)。
 * Claude Code 从 stdin 读 hook JSON payload,输出 permissionDecision。
 * 用法: settings.json PreToolUse hook → hosts/claude/hooks/freeze-hook
 */
import {isAbsolute, resolve, relative} from "node:path";
import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";

/** freeze 状态文件:文件存在即已冻结,内容为冻结边界目录。 */
const FREEZE_STATE = `${homedir()}/.parax/freeze-dir.txt`;

function checkFreeze(
    boundary: string | null,
    filePath: string | null,
): "PASS" | "DENY" {
    if (!boundary) {
        return "PASS";
    }
    const expanded = boundary.startsWith("~/") ? `${homedir()}/${boundary.slice(2)}` : boundary === "~" ? homedir() : boundary;
    if (expanded === "/" || !isAbsolute(expanded)) {
        return "DENY";
    }
    if (!filePath) {
        return "DENY";
    }
    const b = resolve(expanded);
    const f = resolve(filePath);
    if (f === b) {
        return "PASS";
    }
    const rel = relative(b, f);
    const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
    return inside ? "PASS" : "DENY";
}

function readFreezeState(): { frozen: boolean; boundary: string | null } {
    if (!existsSync(FREEZE_STATE)) {
        return {frozen: false, boundary: null};
    }
    const b = readFileSync(FREEZE_STATE, "utf8").trim();
    return {frozen: true, boundary: b.length > 0 ? b : null};
}

/** PreToolUse deny in the contract shape: decision nested under hookSpecificOutput,
 *  reason in permissionDecisionReason (a top-level permissionDecision is ignored). */
function deny(reason: string): void {
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason},
    }));
}

async function main(): Promise<void> {
    let input: { tool_input?: { file_path?: string } } = {};
    try {
        input = JSON.parse(await Bun.stdin.text());
    } catch {
        deny("[freeze] hook payload is malformed — denying write (fail-closed). Use /unfreeze to lift.");
        return;
    }
    const {frozen, boundary} = readFreezeState();
    if (!frozen) {
        process.stdout.write(JSON.stringify({}));
        return;
    }
    if (boundary === null) {
        deny("[freeze] freeze state file exists but is empty (corrupted) — denying write (fail-closed). Use /unfreeze to lift.");
        return;
    }
    const filePath = input.tool_input?.file_path ?? null;
    const expanded = boundary.startsWith("~/")
        ? `${homedir()}/${boundary.slice(2)}`
        : boundary === "~" ? homedir() : boundary;
    const invalidBoundary = expanded === "/" || !isAbsolute(expanded);
    const verdict = checkFreeze(boundary, filePath);
    if (verdict === "DENY") {
        const message = invalidBoundary
            ? `[freeze] write blocked (fail-closed): frozen boundary "${boundary}" is invalid. Use /unfreeze to lift.`
            : !filePath
                ? `[freeze] write blocked (fail-closed): hook payload has no file_path. Use /unfreeze to lift.`
                : `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`;
        deny(message);
    } else {
        process.stdout.write(JSON.stringify({}));
    }
}

if (import.meta.main) {
    main().catch((e) => {
        process.stderr.write(`[freeze-hook] ${(e as Error).message}\n`);
        deny("[freeze] unexpected error — denying write (fail-closed).");
    });
}
