/**
 * @fileoverview 验证生产决策与行为证据的一一对应关系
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
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");

const REQUIRED_CATEGORIES = [
    "careful:",
    "codex-continuity:",
    "codex-status:",
    "codex-subcommand:",
    "planning-host:",
    "planning-phase:",
    "planning-source:",
    "route:",
    "tdd:",
] as const;

describe("production decision coverage", () => {
    test("every discovered decision has exactly one behavioral classification", () => {
        const decisions = discoverProductionDecisionKeys();
        expect(decisions.length).toBeGreaterThan(0);
        expect(SKILL_DECISION_COVERAGE.filter(({status}) => status === "covered").length)
            .toBeGreaterThan(0);
        expect(validateDecisionDiscovery()).toEqual([]);
        const errors = validateDecisionCoverage(ROOT, decisions);
        expect(errors, errors.join("\n")).toEqual([]);
        expect(SKILL_DECISION_COVERAGE).toHaveLength(decisions.length);

        for (const prefix of REQUIRED_CATEGORIES) {
            expect(decisions.some((decision) => decision.startsWith(prefix)), prefix).toBe(true);
        }
    });

    test("each host declares only its own planning decision", () => {
        const decisions = discoverProductionDecisionKeys();
        for (const host of ["claude", "codex", "agy"]) {
            const markers = discoverRenderedDecisionMarkers(ROOT, host).map(({marker}) => marker);
            const hosts = markers.filter(marker => marker.startsWith("planning-host:"));
            expect([...new Set(hosts)]).toEqual([`planning-host:${host}`]);
            expect(decisions).toContain(`planning-host:${host}`);
            const reviewers = ["claude", "codex", "agy"].filter(name => name !== host);
            const sources = markers.filter(marker => marker.startsWith("planning-source:"));
            expect(new Set(sources)).toEqual(new Set([
                ...reviewers.flatMap(name => [`planning-source:${name}-only`, `planning-source:${name}+subagent`]),
                "planning-source:subagent-only", "planning-source:unavailable",
            ]));
        }
    });

    test("rendered decision markers are present in all three generated host products", () => {
        const markers = ["claude", "codex", "agy"].flatMap((hostName) =>
            discoverRenderedDecisionMarkers(ROOT, hostName)
        );
        expect(markers.length).toBeGreaterThan(0);

        for (const {hostName, skill, marker, sourceFile} of markers) {
            if (hostName === "agy") {
                expect(extractDecisionMarkers(agySkillText(skill)), skill).toContain(marker);
                continue;
            }
            const product = hostName === "claude"
                ? join(ROOT, sourceFile.replace(/\.tmpl$/, ""))
                : codexSkillPath(skill);
            expect(existsSync(product), product).toBe(true);
            expect(extractDecisionMarkers(readFileSync(product, "utf8")), product).toContain(marker);
        }
    });
});
