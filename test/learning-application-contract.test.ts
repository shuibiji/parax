/**
 * @fileoverview Prior-learning consumers must turn relevant records into observable work,
 * not treat a successful search or a status sentence as application.
 *
 * Tier: gate | Cost: free | Method: generated resolver contract and consumer render matrix.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

const ROOT = join(import.meta.dir, "..");

function consumers(): string[] {
    return [...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})]
        .filter((relative) =>
            readFileSync(join(ROOT, relative), "utf8").includes("{{PRIOR_LEARNINGS}}")
        )
        .sort();
}

describe("prior learning application contract", () => {
    test("search alone cannot be reported as application", () => {
        const prose = genPriorLearnings();
        expect(prose).toContain("A search result is not an applied learning");
        expect(prose).toContain("artifact, source change, case, or finding");
        expect(prose).toContain("include this completion line");
        expect(prose).toContain("Do not print `Prior learning applied`");
    });

    test("each consumer receives the application contract on both hosts", () => {
        const files = consumers();
        expect(files.length).toBeGreaterThan(0);
        for (const relative of files) {
            const template = readFileSync(join(ROOT, relative), "utf8");
            const skill = relative.split("/")[1]!;
            for (const hostName of ["claude", "codex"] as const) {
                const rendered = renderTemplate(template, skill, getHostConfig(hostName));
                expect(rendered, `${hostName}:${relative}`).toContain(
                    "A search result is not an applied learning",
                );
            }
        }
    });
});
