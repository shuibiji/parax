/**
 * @fileoverview 验证路由提议的跳过条件、两个选项、宿主差异和生成命令执行
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {routingBlockForHost} from "../lib/routing-rules.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";

const ROOT = join(import.meta.dir, "..");

const CLAUDE = genRoutingInjection("${PARAX_ROOT}/bin/", "claude", 2);
const CODEX = genRoutingInjection("${PARAX_ROOT}/bin/", "codex", 2);

describe("genRoutingInjection", () => {
    test("skips spawned sessions", () => {
        expect(CLAUDE).toContain("If `SESSION_KIND` is `spawned`, skip this section silently.");
        expect(CLAUDE).not.toContain("headless");
    });

    test("reports read errors and asks only when routing is absent and the preference permits it", () => {
        expect(CLAUDE).toContain("report any routing or preference read error from stderr, even if another file supplies the rules");
        expect(CLAUDE).toContain("Ask only when `HAS_ROUTING` is `no` and `ROUTING_DECLINED` is `false`");
        expect(CLAUDE).toContain("A blank preference skips the offer for this run.");
    });

    test("uses Claude routing for an omitted or unrecognized host", () => {
        for (const host of [undefined, "other"]) {
            expect(genRoutingInjection("${PARAX_ROOT}/bin/", host, 2)).toBe(CLAUDE);
        }
    });

    test("offers the displayed rules or manual invocation through each host's question format", () => {
        for (const [host, output] of [
            ["claude", CLAUDE],
            ["codex", CODEX],
        ] as const) {
            expect(output).toContain("show the exact `global.path` from `ROUTING_STATUS` and the full rules below");
            expect(output).toContain("Follow AskUserQuestion Format and ask once in the user's language");
            expect(output).toContain("add these rules to that file (recommended), or keep invoking skills manually?");
            expect(output).toContain(`\`\`\`markdown\n${routingBlockForHost(host)}\n\`\`\``);
            expect(output).toContain(`If the user explicitly accepts, run:\n\`\`\`bash\nbun "\${PARAX_ROOT}/bin/parax-routing-write.ts" --host ${host}`);
            expect(output).not.toContain("git add");
        }
        for (const host of ["claude", "codex"]) {
            const first = genRoutingInjection("${PARAX_ROOT}/bin/", host, 1);
            expect(first).toContain("Ask once in chat, in the user's language: add these rules to that file (recommended), or keep invoking skills manually? Wait for the user's answer.");
            expect(first).not.toContain("AskUserQuestion Format");
        }
        expect(CODEX).not.toContain("invoke /parax:plan");
    });

    test("reports the writer's result or continues with its actual error", () => {
        expect(CLAUDE).toContain("report the returned `path` and whether the rules were added (`changed: true`) or already present (`changed: false`)");
        expect(CLAUDE).toContain("On exit 1, report the writer's error and continue the original task.");
    });

    test("records a decline and explains how to undo it", () => {
        expect(CLAUDE).toContain("run `bun \"${PARAX_ROOT}/bin/parax-config.ts\" set routing_declined true`");
        expect(CLAUDE).toContain("`bun \"${PARAX_ROOT}/bin/parax-config.ts\" set routing_declined false`");
        expect(CLAUDE).toContain("If saving fails, report the error, honor the decline for this session and continue the original task.");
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
            ["Inspect a page, take a screenshot, or check browser logs", ["browse"]],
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
                    CLAUDE_CONFIG_DIR: ` ${join(home, "claude config")} `,
                    CODEX_HOME: ` ${join(home, "codex config")} `,
                    PARAX_SESSION_KIND: "interactive",
                    PARAX_ROOT: runtime,
                    PARAX_STATE_ROOT: join(sandbox, "state"),
                };
                const expectedPath = host === "codex"
                    ? join(env.CODEX_HOME.trim(), "AGENTS.md")
                    : join(env.CLAUDE_CONFIG_DIR.trim(), "CLAUDE.md");
                mkdirSync(env.PARAX_STATE_ROOT);
                writeFileSync(join(env.PARAX_STATE_ROOT, "config.json"), JSON.stringify({update_check: "false"}));
                const startup = Bun.spawnSync([process.execPath, `${runtime}/bin/parax-preamble-start.ts`, "--host", host], {cwd: sandbox, env});
                expect(startup.exitCode, startup.stderr.toString()).toBe(0);
                const shown = JSON.parse(startup.stdout.toString().match(/^ROUTING_STATUS: (.+)$/m)![1]!).global.path;
                expect(shown).toBe(expectedPath);
                for (const [index, binDir] of [`${runtime}/bin/`, "${PARAX_ROOT}/bin/"].entries()) {
                    const output = genRoutingInjection(binDir, host, 2);
                    const write = output.split("\n").find((line) => line.startsWith("bun ") && line.includes("parax-routing-write.ts"))!;
                    expect(write).toBeDefined();
                    const written = Bun.spawnSync(["bash", "-c", write], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                    expect(written.exitCode, written.stderr.toString()).toBe(0);
                    const result = JSON.parse(written.stdout.toString());
                    expect(result).toMatchObject({path: shown, changed: index === 0});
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
