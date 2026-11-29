/**
 * @fileoverview 验证先查证据一节的证据要求、三层知识、复用顺序和修根因规则
 */
import {describe, expect, test} from "bun:test";

import {genSearchBeforeBuilding} from "../scripts/resolvers/preamble/gen-search-before-building.ts";

const RAW = genSearchBeforeBuilding("${PARAX_ROOT}");
const OUTPUT = RAW.replace(/\s+/g, " ");

describe("genSearchBeforeBuilding", () => {
    test("requires evidence for technical claims and a source and certainty for anything not directly confirmed", () => {
        expect(OUTPUT).toContain("claims about code behavior, technical facts, feasibility, risk, and execution results need evidence.");
        expect(OUTPUT).toContain("A conclusion that relies on outside material or on reasoning states its source and how certain it is.");
    });

    test("cites a directly confirmed fact as valid evidence", () => {
        expect(OUTPUT).toContain("A fact already confirmed by reading the source or running it is cited as valid evidence (path, line, and snippet, or the execution result).");
    });

    test("treats user goals as requirements and asks only about unresolved tradeoffs", () => {
        expect(OUTPUT).toContain("Treat the user's stated goals, preferences, and constraints as requirements, not claims they must prove.");
        expect(OUTPUT).toContain("If the evidence reveals a conflict that requires the user to make a tradeoff, explain the conflict and ask for their decision.");
    });

    test("describes the three layers as tried and true, new and popular, and first principles", () => {
        expect(OUTPUT).toContain("**Layer 1 (Tried and true)** — standard patterns and battle-tested approaches. Don't reinvent them, but don't assume the obvious answer is right either; checking costs almost nothing.");
        expect(OUTPUT).toContain("**Layer 2 (New and popular)** — current practices, articles, and ecosystem trends. Search for them and scrutinize what you find");
        expect(OUTPUT).toContain("Search results inform your judgment; they are not conclusions.");
        expect(OUTPUT).toContain("**Layer 3 (First principles)** — insights drawn from the specific problem at hand are the most valuable. Label them as reasoning and verify them within the agreed scope. If verification requires a separate experiment, follow the exploration rule above. If an insight conflicts with conventional practice, explain in your response which assumption fails here and why.");
    });

    test("lists the valid evidence types", () => {
        expect(RAW).toContain("| Source code | file path + line number + code snippet |");
        expect(RAW).toContain("| Official docs | URL + direct quote |");
        expect(RAW).toContain("| Official issue | URL + issue number + key reply |");
        expect(RAW).toContain("| Execution result | command + actual output |");
    });

    test("checks precedent for fit, limits experiments to authorized work, and applies the same standard to counter-evidence", () => {
        expect(OUTPUT).toContain("Rule out a precedent if its assumptions don't hold here, if it lacks supporting evidence, or if other evidence contradicts it.");
        expect(OUTPUT).toContain("Even when models agree, verify the claim against source code, official docs, or a real run. For version-specific claims, check the installed version.");
        expect(OUTPUT).toContain("If you find no reliable precedent for this case, say so. Get the user's explicit approval before experimenting; label the work as exploration and test it.");
        expect(OUTPUT).toContain("is a separate step, run by the skills that produce a plan, a case, or code before their second-opinion pass. Whatever it turns up is judged by these same rules.");
    });

    test("reuses the first rung that holds and adds no dependency for a few lines", () => {
        const repo = RAW.indexOf("1. A helper, util, or pattern already in this repo.");
        const stdlib = RAW.indexOf("2. The standard library.");
        const platform = RAW.indexOf("3. A native platform capability.");
        const installed = RAW.indexOf("4. An already-installed dependency — never add a new one for what a few lines cover.");
        expect(repo).toBeGreaterThan(-1);
        expect(stdlib).toBeGreaterThan(repo);
        expect(platform).toBeGreaterThan(stdlib);
        expect(installed).toBeGreaterThan(platform);
        expect(OUTPUT).toContain("before writing new code, stop at the first rung that holds:");
        expect(OUTPUT).toContain("Then build the complete version of what remains.");
    });

    test("fixes bugs at the root cause, once in shared code", () => {
        expect(OUTPUT).toContain("check the callers and confirm the actual root cause. When code shared by several callers is wrong, fix it once in that shared code instead of adding a guard in every caller.");
    });

    test("proceeds when evidence is enough and points to the runtime guide", () => {
        expect(OUTPUT).toContain("Before building on something unfamiliar, check the evidence you already have. If you need more evidence, start with the current codebase. Then check the standard library, platform or framework, and installed dependencies as needed. Look for outside examples only if local evidence falls short.");
        expect(OUTPUT).toContain("When the current code and evidence are enough, proceed. Ask only when missing information would materially change the solution, result, or safety.");
        expect(RAW).toContain("`${PARAX_ROOT}/PARAX.md`");
    });
});
