/**
 * @fileoverview 验证生成的 Skill 路由段覆盖合同列出的全部路由
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {routingBlockForHost} from "../lib/platform/skill-routing-rules.ts";
import {genRoutingInjection} from "../scripts/resolvers/preamble/gen-routing-injection.ts";
import {readGeneratedRoutingSection} from "./helpers/routing-section.ts";

const REPO = join(import.meta.dir, "..");

describe("generated skill routing section", () => {
    test.each([["claude", "/parax:"], ["codex", "$parax-"], ["agy", "/parax-"]] as const)("%s renders all fifteen intents including explicit external review", (host, prefix) => {
        const routing = host === "agy" ? routingBlockForHost(host) : genRoutingInjection("${PARAX_ROOT}/bin/", host, 2);
        expect(routing.match(/^- .+ → invoke /gm)).toHaveLength(15);
        expect(routing).toContain(`Explicit external review → invoke ${prefix}codex`);
    });

    test("the general rule and all fifteen intents reach the generated products", () => {
        const routing = readGeneratedRoutingSection(REPO);
        expect(routing).toContain("Explicit external review → invoke /parax:codex");
        expect(routing).toContain("When the user's request matches an available ParaX skill, invoke that skill through this host's own skill invocation, using its exact ParaX name for this host. When in doubt, invoke the skill.");
        expect(routing).toContain("Code review / check my diff → invoke /parax:review");
        expect(routing).toContain("Design system or plan design review → invoke /parax:design-consultation or /parax:plan-design-review");
        expect(routing).toContain("Prepare and review BDD behavior cases for a formal Plan → invoke /parax:plan-case-review");
        expect(routing).toContain("Inspect a page, take a screenshot, or check browser logs → invoke /parax:browse");
        expect(routing.match(/^- .+ → invoke \/parax:/gm) ?? []).toHaveLength(15);
    });
});
