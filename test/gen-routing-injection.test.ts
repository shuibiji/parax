/**
 * @fileoverview 验证路由提议的跳过条件、两个选项和宿主差异
 */
import {describe, expect, test} from "bun:test";

import {routingBlockForHost} from "../lib/routing-rules.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";

const CLAUDE = genRoutingInjection("${PARAX_ROOT}/bin/", "claude");
const CODEX = genRoutingInjection("${PARAX_ROOT}/bin/", "codex");

describe("genRoutingInjection", () => {
    test("skips spawned and headless sessions", () => {
        expect(CLAUDE).toContain("If `SESSION_KIND` is `spawned` or `headless`, skip this section silently.");
    });

    test("reports a rejected instruction file and stops", () => {
        expect(CLAUDE).toContain("If `HAS_ROUTING` is `error`");
        expect(CLAUDE).toContain("Report `ROUTING_STATUS` and stop this setup");
    });

    test("offers two options with their commands", () => {
        expect(CLAUDE).toContain("- A) Add routing rules to `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md` (recommended)");
        expect(CLAUDE).toContain("- B) No thanks, I'll invoke skills manually");
        expect(CLAUDE).toContain("bun ${PARAX_ROOT}/bin/parax-routing-write.ts --host claude");
        expect(CLAUDE).toContain(routingBlockForHost("claude"));
    });

    test("records a decline and explains how to undo it", () => {
        expect(CLAUDE).toContain("run `bun ${PARAX_ROOT}/bin/parax-config.ts set routing_declined true`");
        expect(CLAUDE).toContain("`bun ${PARAX_ROOT}/bin/parax-config.ts set routing_declined false`");
    });

    test("skips when routing exists or was declined", () => {
        expect(CLAUDE).toContain("Skip if `HAS_ROUTING` is `yes` or `ROUTING_DECLINED` is `true`.");
    });

    test("uses the Codex instruction file, host and block", () => {
        expect(CODEX).toContain("`${CODEX_HOME:-$HOME/.codex}/AGENTS.md`");
        expect(CODEX).toContain("parax-routing-write.ts --host codex");
        expect(CODEX).toContain(routingBlockForHost("codex"));
    });
});
