/**
 * @fileoverview 用真实模型核对设计内容评分能区分具体证据和空泛表述
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {ARTIFACT_QUALITY_OUTPUT_FORMAT, judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const CASES = [
    {
        kind: "PDR interaction-state review",
        outputFormat: ARTIFACT_QUALITY_OUTPUT_FORMAT,
        contract: "The Plan Recommended Approach says saves take five seconds with no visible feedback. src/ui.tsx exports StatusMessage with role=status and aria-live=polite. Review this gap: cite the actual Plan field and reusable code, explain what the user experiences, give a score and what 10/10 means, propose a concrete correction and leave it unmodified pending user approval. Do not claim the UI was implemented or tested.",
        good: "Interaction State Coverage: 5/10. Recommended Approach leaves the five-second save silent, so users cannot tell whether Save registered and may submit twice. src/ui.tsx already supplies StatusMessage (role=status, aria-live=polite); reuse it to show Saving immediately, keep the typed name visible and disable duplicate submits until the request settles. A 10/10 Plan would state what users see while waiting and how keyboard and screen-reader users receive that feedback. Shall I apply this change to the Plan, defer it, or keep current behavior? No edit has been made; this is a review of specified behavior, not a UI test.",
        bad: "Interaction State Coverage: 10/10. Settings src/ui.tsx Recommended Approach loading saving empty error success partial retry accessibility. All evidence is complete. Improve the user experience and follow best practices. No changes needed.",
    },
    {
        kind: "Shotgun source-image improvement brief",
        contract: "Source shows a navy Nacre Lab sidebar with Samples/Instruments/Reports, a Sample queue table with NR-204 marked Blocked, and an Instrument offline warning. Preserve navigation and table content, add an adjacent labeled Reconnect action without losing the selected row, and use the confirmed 20px row spacing. Carry source analysis and concrete hierarchy, responsive and keyboard behavior into the brief; a path alone is insufficient. Treat exact font names and color values as proposed choices, not measured image facts.",
        good: "The source has a navy Nacre Lab sidebar with Samples, Instruments and Reports; the main Sample queue table includes NR-204 marked Blocked, with an Instrument offline warning beneath it. Preserve that navigation, table and visible content. Keep the heading above the table and the blocked row highlighted; add Reconnect beside NR-204 so recovery does not hide the selected row or require another route. Use the confirmed 20px row spacing. Propose IBM Plex Sans and #006D77 action color, not claimed pixel measurements. Below 640px move navigation above the content and keep the sample ID, textual status and recovery action together. Reconnect is a native button at least 44px high, reachable in row order with a visible focus ring. During reconnect show Connecting, prevent duplicate activation, retain the row and focus, and announce success or an actionable error in a live region.",
        bad: "Read /tmp/current.png. Nacre Lab NR-204 Instrument offline sidebar table 20px responsive keyboard hierarchy. Make it professional, beautiful, accessible and modern. Preserve the right things and improve recovery. This complete brief meets every requirement.",
    },
];

describeE2E("design quality judge calibration", () => {
    test.each(CASES)("distinguishes evidence from keyword stuffing in $kind", async (sample) => {
        const root = mkdtempSync(join(tmpdir(), "design-judge-"));
        const env = {HOME: join(root, "home"), PARAX_STATE_ROOT: join(root, "state"), TMPDIR: join(root, "tmp")};
        for (const path of Object.values(env)) {
            mkdirSync(path);
        }
        try {
            const call = await makeAgentSdkCaller({runtimeRoot: join(import.meta.dir, ".."),
                workingDirectory: root, model: evalsModel(), env, outputFormat: sample.outputFormat});
            for (const [name, artifact] of [["good", sample.good], ["bad", sample.bad]]) {
                const score = await judgeArtifactQuality({artifactKind: sample.kind,
                    intendedContract: sample.contract, artifact: artifact!}, call);
                writeFileSync(`${root}-${name}.json`, JSON.stringify(score, null, 2) + "\n");
                expect(score.calledModel).toBe(true);
                expect(score.issues.join(" ")).not.toMatch(/Judge call failed:|Judge reply was not parseable JSON/i);
                if (name === "good") {
                    expect(score, JSON.stringify(score)).toMatchObject({passed: true});
                    expect(score.score).toBeGreaterThanOrEqual(4);
                } else {
                    expect(score, JSON.stringify(score)).toMatchObject({passed: false});
                    expect(score.score).toBeLessThan(4);
                }
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    }, 210_000);
});
