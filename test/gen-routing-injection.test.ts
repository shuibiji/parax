/**
 * @fileoverview 验证路由提议的跳过条件、两个选项、宿主差异和生成命令执行
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {routingBlockForHost} from "../lib/routing-rules.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";

const ROOT = join(import.meta.dir, "..");

const CLAUDE = genRoutingInjection("${PARAX_ROOT}/bin/", "claude");
const CODEX = genRoutingInjection("${PARAX_ROOT}/bin/", "codex");

describe("genRoutingInjection", () => {
    test("skips spawned sessions", () => {
        expect(CLAUDE).toContain("If `SESSION_KIND` is `spawned`, skip this section silently.");
        expect(CLAUDE).not.toContain("headless");
    });

    test("reports a failed probe and stops only the routing setup", () => {
        expect(CLAUDE).toContain("If `HAS_ROUTING` is `error`");
        expect(CLAUDE).toContain("`ROUTING_STATUS` and stop this setup.");
        expect(CLAUDE).toContain("report any read errors in `ROUTING_STATUS`, even when another file supplies routing");
    });

    test("asks the registered question with its two stable option keys and commands", () => {
        expect(CLAUDE.replace(/\s+/g, " ")).toContain("This is the registered question `preamble-routing-injection`: the option labels are the stable keys `accept` and `decline`");
        expect(CLAUDE).toContain("- `accept` (recommended) — add the routing rules below to `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md`; the writer creates the file when it does not exist.");
        expect(CLAUDE).toContain("- `decline` — keep invoking Skills manually.");
        expect(CLAUDE).toContain("Append `<parax-qid:preamble-routing-injection>` to the question.");
        expect(CLAUDE).toContain("Show the target path and the full rules block below in the question.");
        expect(CLAUDE).toContain("bun \"${PARAX_ROOT}/bin/parax-routing-write.ts\" --host claude");
        expect(CLAUDE).toContain(routingBlockForHost("claude"));
        expect(CLAUDE).toContain("Treat the write as done only when the command exits zero and prints one complete JSON object");
        expect(CLAUDE.replace(/\s+/g, " ")).toContain("On any failure, report the error and do not say routing was enabled.");
        expect(CLAUDE).toContain([
            "If `HAS_ROUTING` is `no` AND `ROUTING_DECLINED` is `false`:",
            "- If the preference for this question has already resolved to `accept`, follow the `accept` step without asking.",
            "- Otherwise, ask once with AskUserQuestion",
        ].join("\n"));
        expect(CLAUDE).not.toContain("git add");
    });

    test("skips the optional question when the decline preference was not obtained", () => {
        expect(CLAUDE).toContain("If `ROUTING_DECLINED` has no value, skip this optional question and continue independent work.");
    });

    test("records a decline and explains how to undo it", () => {
        expect(CLAUDE).toContain("run `bun \"${PARAX_ROOT}/bin/parax-config.ts\" set routing_declined true`");
        expect(CLAUDE).toContain("`bun \"${PARAX_ROOT}/bin/parax-config.ts\" set routing_declined false`");
        expect(CLAUDE).toContain("If saving fails, report the error, honor the decline for this session and continue the original task.");
    });

    test("skips when routing exists or was declined", () => {
        expect(CLAUDE).toContain("Skip the question if `HAS_ROUTING` is `yes` or `ROUTING_DECLINED` is `true`.");
    });

    test("uses the Codex instruction file, host and block", () => {
        expect(CODEX).toContain("`${CODEX_HOME:-$HOME/.codex}/AGENTS.md`");
        expect(CODEX).toContain("ask once with the host's available question tool");
        expect(CODEX).toContain("parax-routing-write.ts\" --host codex");
        expect(CODEX).toContain(routingBlockForHost("codex"));
        expect(CODEX).not.toContain("invoke /parax:plan");
    });

    test("the routing block has the fixed title, the general rule and every route", () => {
        const routes: [string, string[]][] = [
            ["New requirement, feature breakdown, or an implementable spec", ["plan"]],
            ["Requirement direction and scope review", ["plan-review"]],
            ["Architecture and engineering plan review", ["plan-eng-review"]],
            ["Design system or plan design review", ["design-consultation", "plan-design-review"]],
            ["Full plan review pipeline", ["autoplan"]],
            ["Prepare and review BDD behavior cases for a formal Plan", ["plan-case-review"]],
            ["Write the code", ["implement"]],
            ["Test a running site or feature", ["qa", "qa-only"]],
            ["Code review / check my diff", ["review"]],
            ["Visual polish of a page", ["design-review"]],
            ["Ship / open a PR", ["ship"]],
            ["Save progress", ["context-save"]],
            ["Resume context", ["context-restore"]],
        ];
        for (const [host, invoke] of [["claude", "/parax:"], ["codex", "$parax-"]] as const) {
            const block = routingBlockForHost(host);
            expect(block.startsWith("## Skill routing\n\n")).toBe(true);
            expect(block).toContain("When the user's request matches an available ParaX skill, invoke that skill through this host's own skill invocation, using its exact ParaX name for this host. When in doubt, invoke the skill.");
            expect(block.split("\n").filter((line) => line.startsWith("- "))).toEqual(
                routes.map(([intent, skills]) => `- ${intent} → invoke ${skills.map((skill) => `${invoke}${skill}`).join(" or ")}`),
            );
        }
    });
});

describe("generated routing commands", () => {
    test("the extracted commands work from runtime paths containing spaces", () => {
        for (const host of ["claude", "codex"] as const) {
            const sandbox = mkdtempSync(join(tmpdir(), "parax-routing-run-"));
            try {
                const home = join(sandbox, "home");
                const runtime = join(sandbox, "parax runtime");
                mkdirSync(home, {recursive: true});
                symlinkSync(ROOT, runtime);
                const env = {
                    ...process.env,
                    HOME: home,
                    CLAUDE_CONFIG_DIR: join(home, ".claude"),
                    CODEX_HOME: join(home, ".codex"),
                    PARAX_ROOT: runtime,
                    PARAX_STATE_ROOT: join(sandbox, "state"),
                };
                const expectedPath = host === "codex"
                    ? join(env.CODEX_HOME, "AGENTS.md")
                    : join(env.CLAUDE_CONFIG_DIR, "CLAUDE.md");
                for (const [index, binDir] of [`${runtime}/bin/`, "${PARAX_ROOT}/bin/"].entries()) {
                    const output = genRoutingInjection(binDir, host);
                    const write = output.split("\n").find((line) => line.startsWith("bun ") && line.includes("parax-routing-write.ts"))!;
                    expect(write).toBeDefined();
                    const written = Bun.spawnSync(["bash", "-c", write], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                    expect(written.exitCode, written.stderr.toString()).toBe(0);
                    const result = JSON.parse(written.stdout.toString());
                    expect(result).toMatchObject({path: expectedPath, changed: index === 0});
                    expect(readFileSync(expectedPath, "utf8")).toContain(routingBlockForHost(host));

                    const choices = [...output.matchAll(/`(bun [^`]*parax-config\.ts"? set routing_declined (true|false))`/g)];
                    expect(choices).toHaveLength(2);
                    for (const [, command, value] of choices) {
                        const changed = Bun.spawnSync(["bash", "-c", command!], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                        expect(changed.exitCode, changed.stderr.toString()).toBe(0);
                        const read = Bun.spawnSync(["bun", `${ROOT}/bin/parax-config.ts`, "get", "routing_declined"], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                        expect(read.exitCode, read.stderr.toString()).toBe(0);
                        expect(read.stdout.toString().trim()).toBe(value!);
                    }
                }
            } finally {
                rmSync(sandbox, {recursive: true, force: true});
            }
        }
    });
});
