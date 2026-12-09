/**
 * @fileoverview 为 Claude 挂载的 Careful Bash Hook 输出权限决定
 */
import {CAREFUL_VERDICT, checkCareful} from "../../../lib/careful-policy.ts";

interface CarefulHookInput {
    hook_event_name?: unknown;
    tool_name?: unknown;
    cwd?: unknown;
    tool_input?: {command?: unknown};
}

/**
 * 输出本次命令的询问或拒绝
 * @param decision 宿主权限决定
 * @param reason 具体风险或检查失败原因
 */
function decide(decision: "ask" | "deny", reason: string): void {
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: decision,
            permissionDecisionReason: `[careful] ${reason}`,
        },
    }));
}

/**
 * 解析完整事件并执行命令检查
 */
async function main(): Promise<void> {
    const raw = await Bun.stdin.text();
    if (!raw) {
        process.stdout.write("{}");
        return;
    }
    let input: CarefulHookInput | null;
    try {
        input = JSON.parse(raw) as CarefulHookInput | null;
    } catch {
        decide("ask", "Could not parse the tool payload to safety-check this command.");
        return;
    }
    if ((input?.hook_event_name && input.hook_event_name !== "PreToolUse")
        || (input?.tool_name && input.tool_name !== "Bash")) {
        process.stdout.write("{}");
        return;
    }
    const command = typeof input?.tool_input?.command === "string" ? input.tool_input.command : null;
    const cwd = typeof input?.cwd === "string" && input.cwd ? input.cwd : process.cwd();
    const result = checkCareful(command, cwd);
    if (result.verdict === CAREFUL_VERDICT.PASS) {
        process.stdout.write("{}");
        return;
    }
    decide(result.verdict === CAREFUL_VERDICT.HIGH ? "deny" : "ask", `${result.reason}\nCommand: ${command}`);
}

if (import.meta.main) {
    main().catch((error) => {
        decide("ask", `Safety checks could not complete: ${(error as Error).message}`);
    });
}
