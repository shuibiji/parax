import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {readGeneratedRoutingSection} from "./helpers/routing-section.ts";

const REPO = join(import.meta.dir, "..");

describe("generated skill routing section", () => {
    test("human-language intents map to all seven production skills", () => {
        const routing = readGeneratedRoutingSection(REPO);
        expect(routing).toContain("invoke it via the Skill tool");
        expect(routing).toContain("When in doubt, invoke the skill");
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
