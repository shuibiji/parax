/**
 * @fileoverview 验证生成的 Skill 路由段覆盖生产工作流
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {readGeneratedRoutingSection} from "./helpers/routing-section.ts";

const REPO = join(import.meta.dir, "..");

describe("generated skill routing section", () => {
    test("human-language intents map to all seven production skills", () => {
        const routing = readGeneratedRoutingSection(REPO);
        expect(routing).toContain("ALWAYS invoke the exact named parax skill using the Skill tool as your FIRST action");
        expect(routing).toContain("do NOT substitute a similarly named built-in skill");
        expect(routing).toContain(
            "Code review / check my diff → invoke /parax:review",
        );
        expect(routing).toContain(
            "Search or prune what past sessions recorded → invoke /parax:learn",
        );
        for (const skill of [
            "plan",
            "autoplan",
            "plan-case",
            "implement",
            "review",
            "ship",
            "learn",
        ]) {
            expect(routing).not.toContain(`- ${skill} → invoke`);
        }
        expect(routing.match(/→ invoke \/parax:/g) ?? []).toHaveLength(7);
    });
});
