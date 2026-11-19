/**
 * @fileoverview 验证两次浏览器查询、准备命令和两个调用方的处理方式
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

const REVIEW = genBrowserCapabilityProbe("design-review", "claude").replace(/\s+/g, " ");
const HTML = genBrowserCapabilityProbe("design-html", "codex").replace(/\s+/g, " ");

describe("genBrowserCapabilityProbe", () => {
    test.each(["claude", "codex"])("preserves the setup failure separately from the recheck for %s", (host) => {
        const home = mkdtempSync(join(tmpdir(), "parax-browser-command-"));
        try {
            const commands = join(home, "commands");
            const runtime = join(home, "runtime with spaces");
            mkdirSync(commands);
            writeFileSync(join(commands, "bun"), `#!/bin/sh\nprintf '%s\\0' bun "$@"\n`, {mode: 0o755});
            writeFileSync(join(commands, "parax"), `#!/bin/sh\nprintf '%s\\0' parax "$@"\necho 'preparation failed' >&2\nexit 17\n`, {mode: 0o755});
            for (const caller of ["design-html", "design-review"] as const) {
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
                    expect(result.stdout.toString().split("\0").slice(0, -1)).toEqual(preparing
                        ? ["parax", "setup", "--host", host, "--custom", "--with", "browser", "--quiet"]
                        : ["bun", join(runtime, "bin", "parax-browser.ts"), "status"]);
                }
                expect(blocks).toHaveLength(3);
            }
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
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
