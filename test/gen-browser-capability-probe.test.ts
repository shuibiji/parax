/**
 * @fileoverview 验证两次浏览器查询、准备命令和三个调用方的处理方式
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

const REVIEW = genBrowserCapabilityProbe("design-review", "claude").replace(/\s+/g, " ");
const HTML = genBrowserCapabilityProbe("design-html", "codex").replace(/\s+/g, " ");

describe("genBrowserCapabilityProbe", () => {
    test.each(["claude", "codex", "agy"])("preserves the setup failure separately from the recheck for %s", (host) => {
        const home = mkdtempSync(join(tmpdir(), "parax-browser-command-"));
        try {
            const commands = join(home, "commands");
            const runtime = join(home, "runtime with spaces");
            mkdirSync(commands);
            writeFileSync(join(commands, "bun"), `#!/bin/sh\nprintf '%s\\0' bun "$@"\n`, {mode: 0o755});
            writeFileSync(join(commands, "parax"), `#!/bin/sh\nprintf '%s\\0' parax "$@"\necho 'preparation failed' >&2\nexit 17\n`, {mode: 0o755});
            for (const caller of ["browse", "design-html", "design-review"] as const) {
                const blocks = [...genBrowserCapabilityProbe(caller, host).matchAll(/```bash\n([\s\S]*?)```/g)];
                for (const [index, block] of blocks.entries()) {
                    const result = Bun.spawnSync([Bun.which("bash")!, "-c", block[1]!], {
                        cwd: home,
                        env: {HOME: home, TMPDIR: home, PATH: commands, PARAX_ROOT: runtime,
                            CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex")},
                        stdout: "pipe", stderr: "pipe",
                    });
                    const preparing = index === 1;
                    expect(result.exitCode).toBe(preparing ? 17 : 0);
                    expect(result.stderr.toString()).toBe(preparing ? "preparation failed\n" : "");
                    const expectedArgs = preparing
                        ? ["parax", "setup", "--host", host, "--quiet"]
                        : ["bun", join(runtime, "bin", "parax-browser.ts"), "status"];
                    expect(result.stdout.toString()).toBe(`${expectedArgs.join("\0")}\0`);
                }
                expect(blocks).toHaveLength(3);
            }
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test.each(["claude", "codex", "agy"])("browse checks the authorized browser before any page or setup action on %s", (host) => {
        const gate = genBrowserCapabilityProbe("browse", host);
        const introduction = gate.split("```bash")[0]!;
        expect(introduction).toContain("Before the first page action, check browser availability:");
        expect(introduction).toContain("both status checks and the first browser launch (PARAX_BROWSER_CDP_ENDPOINT or PARAX_BROWSER_EXECUTABLE_PATH)");
        expect(introduction).toContain("omit any inherited CDP endpoint from those calls and from any authorized restart");
        expect(introduction).toContain("running: false, report that no ParaX session is active and stop before setup or any page action");
        expect(introduction).toContain("Take the snapshot only after navigation succeeds. If navigation fails, report its error and stop.");
        const text = gate.replace(/\s+/g, " ");
        expect(text).toContain("fails or gives no boolean result, report its exit code and diagnostic");
        expect(text).toContain("While approval is pending, stop without running setup or a page action");
        expect(text).toContain("After setup returns, even on failure, run the check once more in a separate call");
        expect(text).toContain("If the recheck returns `false`, report its `reason`");
        expect(text).toContain("If the user declines setup, the recheck returns `false`, or availability is unverified, report BLOCKED, stop before any page command, and do not use another browser");
    });

    test("continues once without checking again when available", () => {
        expect(REVIEW).toContain("When it is `true`, continue and do not check again during the same run.");
    });

    test("asks about reinstalling the host integration before running setup", () => {
        expect(REVIEW).toContain('Only when the initial check returns `false`, report its `reason` and ask: "Reinstall this host\'s integration and prepare the browser dependencies now (recommended)?" If the user agrees, run:');
        expect(REVIEW).toContain("If setup fails, report its exit code and diagnostic. After setup returns, even on failure, run the check once more in a separate call:");
    });

    test("uses the caller's exit when availability is unverified or the browser remains unavailable", () => {
        for (const output of [REVIEW, HTML]) {
            expect(output).toContain("If either status check fails or gives no boolean result, report its exit code and diagnostic and say browser availability is unverified.");
            expect(output).toContain("If the recheck returns `false`, report its `reason`.");
            expect(output).toContain("must not be replaced with ad-hoc Playwright.");
        }
        const fallback = "If the user declines setup, the recheck returns `false`, or availability is unverified, ";
        expect(REVIEW).toContain(fallback + "stop; do not create or finalize a run or audit.");
        expect(HTML).toContain(fallback + "say that automatic viewport verification was not run, and continue the preview and feedback loop with the existing preview method.");
    });
});
