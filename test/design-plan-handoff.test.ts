/**
 * @fileoverview 验证正式 Plan 批准图夹具通过真实浏览器与发布读取器交接
 */
import {expect, test} from "bun:test";
import {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {join} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture} from "./helpers/design-html-e2e-fixture.ts";
import {DESIGN_FIXTURE_SLUG, publishedCheckoutPlan} from "./helpers/design-plan-e2e-fixture.ts";

test("published Plan records the rendered PNG without leaking its image-only marker into prose", () => {
    const fx = fixture("plan-handoff");
    try {
        const {planPath, mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
        expect(planPath).toStartWith(`parax-plan://${DESIGN_FIXTURE_SLUG}/`);
        const plan = readStoredPlan(join(fx.root, ".parax"), planPath).body;
        expect(plan).toContain(mockup);
        expect(plan).not.toContain("RV-731");
        expect(readImageMetadata(mockup)).toMatchObject({mimeType: "image/png", width: 768});
        const status = Bun.spawnSync(["git", "status", "--porcelain"], {
            cwd: fx.root, stdout: "pipe", stderr: "pipe",
        });
        expect(status.exitCode, status.stderr.toString()).toBe(0);
        expect(status.stdout.toString()).toBe("");
    } finally {
        Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
            {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                TMPDIR: fx.browserTmp, SLUG: "fixture", PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG}, stdout: "ignore", stderr: "ignore"});
        fx.cleanup();
    }
}, 120_000);
