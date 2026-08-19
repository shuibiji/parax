/**
 * @fileoverview Production decisions and their behavioral evidence form one exact set.
 *
 * Tier: gate. Cost: free. Method: discover decisions from production taxonomies and
 * rendered skill products, then require one covered or explicitly missing record each.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {
    SKILL_DECISION_COVERAGE,
    validateDecisionCoverage,
} from "./helpers/skill-decision-coverage.ts";
import {
    discoverProductionDecisionKeys,
    discoverRenderedDecisionMarkers,
    extractDecisionMarkers,
    validateDecisionDiscovery,
} from "./helpers/skill-decision-discovery.ts";

const ROOT = join(import.meta.dir, "..");

const REQUIRED_CATEGORIES = [
    "careful:",
    "codegraph-exit:",
    "codex-continuity:",
    "codex-status:",
    "codex-subcommand:",
    "planning-host:",
    "planning-phase:",
    "planning-source:",
    "question:",
    "route:",
    "tdd:",
] as const;

describe("production decision coverage", () => {
    test("every discovered decision has exactly one behavioral classification", () => {
        const decisions = discoverProductionDecisionKeys();
        expect(decisions.length).toBeGreaterThan(0);
        expect(SKILL_DECISION_COVERAGE.filter(({status}) => status === "covered").length)
            .toBeGreaterThan(0);
        expect(SKILL_DECISION_COVERAGE).toHaveLength(decisions.length);
        expect(validateDecisionDiscovery()).toEqual([]);
        expect(validateDecisionCoverage()).toEqual([]);

        for (const prefix of REQUIRED_CATEGORIES) {
            expect(decisions.some((decision) => decision.startsWith(prefix)), prefix).toBe(true);
        }
    });

    test("Claude and Codex planning host branches are separate production decisions", () => {
        const claude = discoverRenderedDecisionMarkers(ROOT, "claude")
            .map(({marker}) => marker);
        const codex = discoverRenderedDecisionMarkers(ROOT, "codex")
            .map(({marker}) => marker);
        const decisions = discoverProductionDecisionKeys();

        expect(claude).toContain("planning-host:claude");
        expect(claude).not.toContain("planning-host:codex");
        expect(codex).toContain("planning-host:codex");
        expect(codex).not.toContain("planning-host:claude");
        expect(decisions).toContain("planning-host:claude");
        expect(decisions).toContain("planning-host:codex");
    });

    test("rendered decision markers are present in both generated host products", () => {
        const markers = ["claude", "codex"].flatMap((hostName) =>
            discoverRenderedDecisionMarkers(ROOT, hostName)
        );
        expect(markers.length).toBeGreaterThan(0);

        for (const {hostName, skill, marker, sourceFile} of markers) {
            const product = hostName === "claude"
                ? join(ROOT, sourceFile.replace(/\.tmpl$/, ""))
                : join(ROOT, ".agents", "skills", `parax-${skill}`, "SKILL.md");
            expect(existsSync(product), product).toBe(true);
            expect(extractDecisionMarkers(readFileSync(product, "utf8")), product).toContain(marker);
        }
    });
});
