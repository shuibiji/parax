/**
 * @fileoverview 验证先查证据一节的证据要求、三层知识、复用顺序和修根因规则
 */
import {describe, expect, test} from "bun:test";

import {getHostConfig} from "../hosts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {genSearchBeforeBuilding} from "../scripts/resolvers/preamble/gen-search-before-building.ts";

const RAW = genSearchBeforeBuilding("${PARAX_ROOT}");
const OUTPUT = RAW.replace(/\s+/g, " ");

describe("genSearchBeforeBuilding", () => {
    test("requires evidence for technical claims and a source and certainty for anything not directly confirmed", () => {
        expect(OUTPUT).toContain("claims about code behavior, technical facts, feasibility, risk, and execution results need evidence.");
        expect(OUTPUT).toContain("For conclusions based on outside material or reasoning, state the source and how certain you are.");
    });

    test("cites a directly confirmed fact as valid evidence", () => {
        expect(OUTPUT).toContain("For facts you confirm from source or a real run, cite the path, line and snippet, or the command and its output.");
    });

    test("treats user goals as requirements and asks only about unresolved tradeoffs", () => {
        expect(OUTPUT).toContain("Treat the user's stated goals, preferences, and constraints as requirements, not claims they must prove.");
        expect(OUTPUT).toContain("Use direct evidence to settle technical questions within those requirements. If the evidence reveals a conflict that calls for a user decision, explain the tradeoff and ask.");
    });

    test("describes the three layers as tried and true, new and popular, and first principles", () => {
        expect(OUTPUT).toContain("**Layer 1 (Tried and true):** Reuse standard patterns, but check that the obvious answer works here.");
        expect(OUTPUT).toContain("**Layer 2 (New and popular):** Check the assumptions behind current practices and actively look for cases where they fail in this project. If you need more evidence, follow the search rule above.");
        expect(OUTPUT).toContain("Search results inform your judgment; they are not conclusions.");
        expect(OUTPUT).toContain("**Layer 3 (First principles):** Insights from this specific problem matter most. Label them as reasoning and verify them within the agreed scope. For a separate experiment, follow the exploration rule above. If an insight contradicts conventional practice, tell the user which assumption fails here and why.");
    });

    test("lists the valid evidence types", () => {
        expect(RAW).toContain("| Source code | file path + line number + code snippet |");
        expect(RAW).toContain("| Official docs | URL + direct quote |");
        expect(RAW).toContain("| Official issue | URL + issue number + key reply |");
        expect(RAW).toContain("| Execution result | command + actual output |");
    });

    test("checks precedent for fit and requires approval for experiments", () => {
        expect(OUTPUT).toContain("Rule out a precedent if its assumptions fail here, it lacks supporting evidence, or other evidence contradicts it.");
        expect(OUTPUT).toContain("Even when models agree, verify the claim against source code, official docs, or a real run. For version-specific claims, check the installed version.");
        expect(OUTPUT).toContain("If no reliable precedent fits, say so. Get the user's explicit approval before experimenting, label the work as exploration, and test it.");
    });

    test("reuses the first rung that holds and adds no dependency for a few lines", () => {
        const repo = RAW.indexOf("1. This repository: its existing code and tests, including helpers, utilities, and patterns you can reuse.");
        const stdlib = RAW.indexOf("2. The standard library.");
        const platform = RAW.indexOf("3. A native platform or framework capability.");
        const installed = RAW.indexOf("4. An already-installed dependency. Don't add a dependency for work a few lines can do.");
        expect(repo).toBeGreaterThan(-1);
        expect(stdlib).toBeGreaterThan(repo);
        expect(platform).toBeGreaterThan(stdlib);
        expect(installed).toBeGreaterThan(platform);
        expect(OUTPUT).toContain("If you need more evidence or are about to write new code, check these sources in order. Stop at the first one that meets the need:");
        expect(OUTPUT).toContain("When writing code, build only what is still missing, and build it fully.");
    });

    test("fixes bugs at the root cause, once in shared code", () => {
        expect(OUTPUT).toContain("Check the callers to find the root cause. If the fault is in shared code, fix it once there instead of adding guards in every caller.");
    });

    test("proceeds when evidence is enough and points to the runtime guide", () => {
        expect(OUTPUT).toContain("Before building on something unfamiliar, check the evidence you already have.");
        expect(OUTPUT).toContain("Follow the skill's own search steps and permission rules. When you need evidence for an unfamiliar approach outside those steps, consult outside examples only if local evidence falls short. If the user declined public search, work with the evidence already available.");
        expect(OUTPUT).toContain("Proceed when the current code and evidence are enough. Ask only when missing information would materially change the solution, result, or safety.");
        expect(OUTPUT).toContain("Do not add a turn just to satisfy a format.");
        expect(RAW).toContain("`${PARAX_ROOT}/PARAX.md`");
    });

    test("starts with the search heading and links to the supplied runtime root", () => {
        const output = genSearchBeforeBuilding("/fixture/runtime");
        expect(output).toStartWith("## Search Before Building\n");
        expect(output).toContain("`/fixture/runtime/PARAX.md`");
        expect(output).not.toContain("${PARAX_ROOT}");
    });

    test("resolves the guide path for each host", () => {
        expect(applyPathRewrites(RAW, getHostConfig("claude"))).toContain("`${PARAX_ROOT}/PARAX.md`");
        expect(applyPathRewrites(RAW, getHostConfig("codex"))).toContain("`${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/PARAX.md`");
        expect(applyPathRewrites(RAW, getHostConfig("agy"))).toContain("`${PARAX_ROOT:-$HOME/.parax/runtimes/agy}/PARAX.md`");
    });
});
