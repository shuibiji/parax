/**
 * @fileoverview 验证证据分级、调查深度和提问条件
 */
import {describe, expect, test} from "bun:test";

import {genSearchBeforeBuilding} from "../scripts/resolvers/preamble/gen-search-before-building.ts";

const OUTPUT = genSearchBeforeBuilding("${PARAX_ROOT}");

describe("genSearchBeforeBuilding", () => {
    test("requires graded evidence for claims", () => {
        expect(OUTPUT).toContain("**Core rule: claims about code behavior, technical facts, feasibility, risk, and execution results\nneed evidence.");
        expect(OUTPUT).toContain("1. **Layer 1 (Established convention)**");
        expect(OUTPUT).toContain("2. **Layer 2 (Emerging practice)**");
        expect(OUTPUT).toContain("3. **Layer 3 (First principles)**");
    });

    test("treats user goals as requirements and asks about conflicts", () => {
        expect(OUTPUT).toContain("Treat the user's stated goals, preferences, and constraints as requirements, not claims they must\nprove.");
        expect(OUTPUT).toContain("show the\nconflict and ask the user to resolve it");
    });

    test("matches investigation depth to the task", () => {
        expect(OUTPUT).toContain("Do not scan the\nwhole repository");
        expect(OUTPUT).toContain("Escalate only when local evidence reveals wider impact");
    });

    test("lists the valid evidence types", () => {
        expect(OUTPUT).toContain("| Source code | file path + line number + code snippet |");
        expect(OUTPUT).toContain("| Official docs | URL + direct quote |");
        expect(OUTPUT).toContain("| Official issue | URL + issue number + key reply |");
    });

    test("proceeds when evidence is enough and points to the runtime guide", () => {
        expect(OUTPUT).toContain("When the current code and evidence are enough, proceed.");
        expect(OUTPUT).toContain("See `${PARAX_ROOT}/PARAX.md`.");
    });
});
