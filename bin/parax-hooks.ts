/**
 * @fileoverview PreToolUse 钩子:freeze(写越界 deny)+ careful(破坏性命令 ask)。
 * 用法: bun parax-hooks.ts <freeze|careful> (从 stdin 读 hook JSON payload)
 */
import {isAbsolute, resolve, relative} from "node:path";
import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";

type HookDecision = Record<string, never> | { permissionDecision: "deny" | "ask"; message: string };

const RM_WHITELIST = [
    "node_modules",
    "dist",
    ".next",
    "build",
    "target",
    "coverage",
    "__pycache__",
    ".cache",
    ".turbo",
];

/** freeze 状态文件路径:文件存在即已冻结,内容为冻结边界目录。 */
const FREEZE_STATE = `${homedir()}/.parax/freeze-dir.txt`;

function freezeDecision(
    boundary: string | null,
    filePath: string | null,
    stateFile?: string,
): HookDecision {
    if (checkFreeze(boundary, filePath, stateFile) !== "DENY") {
        return {};
    }
    const message = filePath
        ? `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`
        : `[freeze] write blocked (fail-closed): frozen boundary "${boundary}" is invalid or the hook payload is malformed. Use /unfreeze to lift.`;
    return {permissionDecision: "deny", message};
}

function carefulDecision(command: string | null): HookDecision {
    return checkCareful(command) === "ASK"
        ? {
            permissionDecision: "ask",
            message: `[careful] potentially destructive command: ${command}. Confirm to proceed.`,
        }
        : {};
}

function checkFreeze(
    boundary: string | null,
    filePath: string | null,
    stateFile?: string,
): "PASS" | "DENY" {
    if (!boundary) {
        // 未冻结,零开销
        return "PASS";
    }
    const expanded = boundary.startsWith("~/") ? `${homedir()}/${boundary.slice(2)}` : boundary === "~" ? homedir() : boundary;
    if (expanded === "/" || !isAbsolute(expanded)) {
        // 边界非法(含未展开的~) → 硬拦,不静默放行
        return "DENY";
    }
    if (!filePath) {
        // 非文件操作工具(如 Bash),不拦
        return "PASS";
    }
    if (stateFile && resolve(filePath) === resolve(stateFile)) {
        // 状态文件自身,始终可写
        return "PASS";
    }
    // 归一化路径后用 relative 判定包含关系:
    // resolve 消灭 ../ 逃逸;relative 用 .. 起头的相对路径 = 在边界外。
    // 同前缀不同目录(如 /repo 和 /repo2)不会被误判为包含。
    const b = resolve(expanded);
    const f = resolve(filePath);
    if (f === b) {
        return "PASS";
    }
    const rel = relative(b, f);
    const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
    return inside ? "PASS" : "DENY";
}

function checkCareful(command: string | null): "PASS" | "ASK" {
    if (!command || command.trim().length === 0) {
        return "PASS";
    }
    const cmd = command;

    // rm:仅拦 -r/-f/--recursive/--force 变体,不误伤 git rm/npm rm/普通 rm。
    if (
        /\brm\s+(-[a-z]*[rf][a-z]*|--recursive|--force)\b/i.test(cmd)
    ) {
        if (/(&&|\|\||;)/.test(cmd)) {
            // 含 shell 操作符,无法可靠拆目标,保守拦
            return "ASK";
        }
        const targets = cmd
            .replace(/.*\brm\s+(?:-[a-z]*\s+|--recursive\s+)*/i, "")
            .split(/\s+/)
            .filter((t) => t.length > 0 && !t.startsWith("-"));
        for (const t of targets) {
            if (t.includes("..")) {
                // 含 .. 路径遍历,不安全
                return "ASK";
            }
            if (/[$\x60{}*?~]/.test(t)) {
                // shell 展开符,无法静态判定。\x60 即反引号:写成转义是为了保持全文件反引号
                // 成对(声明顺序扫描按反引号成对剥模板串,落单反引号会让文件被判不可扫描)。
                return "ASK";
            }
            const head = t.replace(/^\.?\//, "").split("/")[0]!;
            if (!RM_WHITELIST.includes(head)) {
                // 非白名单目标
                return "ASK";
            }
        }
        // 全是构建产物白名单
        return "PASS";
    }

    // 数据库破坏
    if (/\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE)\b/i.test(cmd)) {
        return "ASK";
    }
    // git 强制推送(不含 --force-with-lease)
    if (/\bgit\s+push\b.*(--force(?!-with-lease)\b|(\s)-f\b)/i.test(cmd)) {
        return "ASK";
    }
    // git 硬重置
    if (/\bgit\s+reset\s+--hard\b/i.test(cmd)) {
        return "ASK";
    }
    // git 丢弃本地修改
    if (/\bgit\s+(checkout|restore)\s+\.(\s|$)/i.test(cmd)) {
        return "ASK";
    }
    // k8s 删除资源
    if (/\bkubectl\s+delete\b/i.test(cmd)) {
        return "ASK";
    }
    // docker 强制删除/清理
    if (
        /\bdocker\s+(rm\s+-f|container\s+rm|rmi\s+-f|system\s+prune|volume\s+rm|network\s+rm)\b/i.test(
            cmd,
        )
    ) {
        return "ASK";
    }

    return "PASS";
}

/* ---- dispatch ---- */

function readFreezeState(): { frozen: boolean; boundary: string | null } {
    if (!existsSync(FREEZE_STATE)) {
        return {frozen: false, boundary: null};
    }
    const b = readFileSync(FREEZE_STATE, "utf8").trim();
    return {frozen: true, boundary: b.length > 0 ? b : null};
}

async function main(): Promise<void> {
    const cmd = process.argv[2] ?? "";

    if (cmd === "freeze") {
        let input: { tool_input?: { file_path?: string } } = {};
        try {
            input = JSON.parse(await Bun.stdin.text());
        } catch {
            process.stdout.write(
                JSON.stringify({
                    permissionDecision: "deny",
                    message: "[freeze] hook payload is malformed — denying write (fail-closed). Use /unfreeze to lift."
                }),
            );
            return;
        }
        const {frozen, boundary} = readFreezeState();
        if (!frozen) {
            process.stdout.write(JSON.stringify({}));
            return;
        }
        if (boundary === null) {
            process.stdout.write(
                JSON.stringify({
                    permissionDecision: "deny",
                    message: "[freeze] freeze state file exists but is empty (corrupted) — denying write (fail-closed). Use /unfreeze to lift."
                }),
            );
            return;
        }
        const filePath = input.tool_input?.file_path ?? null;
        process.stdout.write(JSON.stringify(freezeDecision(boundary, filePath, FREEZE_STATE)));
        return;
    }

    if (cmd === "careful") {
        let input: { tool_input?: { command?: string } } = {};
        try {
            input = JSON.parse(await Bun.stdin.text());
        } catch {
            process.stdout.write(JSON.stringify({}));
            return;
        }
        process.stdout.write(JSON.stringify(carefulDecision(input.tool_input?.command ?? null)));
        return;
    }

    process.stderr.write("hooks: unknown subcommand (freeze | careful)\n");
    process.exit(1);
}

if (import.meta.main) {
    main().catch((e) => {
        process.stderr.write(`[hooks] ${(e as Error).message}\n`);
        const cmd = process.argv[2] ?? "";
        if (cmd === "freeze") {
            process.stdout.write(JSON.stringify({
                permissionDecision: "deny",
                message: "[freeze] unexpected error — denying write (fail-closed)."
            }));
        } else {
            process.stdout.write(JSON.stringify({}));
        }
    });
}
