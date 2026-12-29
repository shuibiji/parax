/**
 * @fileoverview 验证 CASE 场景与正式 Plan 中准确批准图片路径的对应关系
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withProjectWrite} from "../lib/db";
import {
    checkCaseVisualTargets,
    extractCaseVisualTargets,
} from "../lib/services/case-visual-target.ts";

const READY = "/designs/dashboard-ready-20260908/variant-A.png";
const EMPTY = "/designs/dashboard-empty-20260908/variant-B.png";
const CHECKOUT = "/designs/checkout-20260908/variant-C.png";
const WITH_TARGETS = `### S1: Dashboard ready
<!-- parax-visual-target: ${READY} -->
Given the user opens the dashboard
When the data finishes loading
Then the summary cards are visible

### S2: Dashboard empty
<!-- parax-visual-target: ${EMPTY} -->
Given the account has no records
When the user opens the dashboard
Then the empty state action is visible
`;

describe("CASE visual target binding", () => {
    test("binds each scenario to one exact approved image path", () => {
        expect(extractCaseVisualTargets(WITH_TARGETS)).toEqual([
            {scenarioId: "S1", path: READY},
            {scenarioId: "S2", path: EMPTY},
        ]);
        expect(checkCaseVisualTargets(WITH_TARGETS, [READY, EMPTY])).toEqual([]);
    });

    test("rejects unknown targets and approved images with no CASE scenario", () => {
        expect(checkCaseVisualTargets(WITH_TARGETS, [READY, CHECKOUT])).toEqual([
            `S2 references unknown visual target: ${EMPTY}`,
            `Approved visual target has no CASE scenario: ${CHECKOUT}`,
        ]);
    });

    test("preserves spaces pipes and backslashes in the exact image path", () => {
        const path = "/designs/dashboard ready-20260908/name\\part|image.png";
        const body = WITH_TARGETS.replace(READY, path);
        expect(extractCaseVisualTargets(body)[0]).toEqual({scenarioId: "S1", path});
        expect(checkCaseVisualTargets(body, [path, EMPTY])).toEqual([]);
    });

    test("accepts approved relative targets and asset IDs and rejects parent segments", () => {
        const paths = ["designs/relative.png", "a34343e9-16eb-4a68-933d-7cf445903d1d"];
        const body = WITH_TARGETS.replace(READY, paths[0]!).replace(EMPTY, paths[1]!);
        expect(checkCaseVisualTargets(body, paths)).toEqual([]);
        expect(() => extractCaseVisualTargets(body.replace(paths[0]!, "../relative.png"))).toThrow("Invalid visual target");
    });

    test("the generated Plan Case Review command resolves approved keys to paths in row order", () => {
        const root = join(import.meta.dir, "..");
        const product = readFileSync(join(root, "skills/plan-case-review/SKILL.md"), "utf8");
        expect(product).toContain("Copy each `approvedMockups[].path` verbatim into `<!-- parax-visual-target: <approved-key> -->`");
        const command = [...product.matchAll(/```bash\n([\s\S]*?)```/g)].find(match => match[1]!.includes("mockupPaths"))![1]!;
        const state = mkdtempSync(join(tmpdir(), "parax-case-images-"));
        try {
            withProjectWrite(state, "demo", (db, project, user) => db.run(`INSERT INTO parax_assets
                (id, created_by, created_at, updated_by, updated_at, project_id, rel_path, mime_type, size_bytes, owner_table, owner_id)
                VALUES ('image-id', ?1, 'now', ?1, 'now', ?2, 'designs/empty.png', 'image/png', 1, 'parax_designs', 'design')`, [user, project]));
            const keys = [READY, "designs/ready.png", "image-id"];
            const result = Bun.spawnSync(["bash", "-c", command], {env: {
                ...process.env, PARAX_ROOT: root, PARAX_STATE_ROOT: state, PLAN_FILE: "parax-plan://demo/demo--main-plan-20261001-120000.md",
                PLAN_SNAPSHOT: JSON.stringify({approvedMockups: keys.map(path => ({path}))}),
            }});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(JSON.parse(result.stdout.toString())).toEqual([
                READY, join(state, "projects/demo/designs/ready.png"), join(state, "projects/demo/designs/empty.png"),
            ]);
        } finally {
            rmSync(state, {recursive: true, force: true});
        }
    });

    test("rejects duplicate markers in one scenario and markers outside a scenario", () => {
        const malformed = `<!-- parax-visual-target: ${CHECKOUT} -->
### S1: Duplicate
<!-- parax-visual-target: ${READY} -->
Given a precondition
When an action occurs
Then an outcome is visible
<!-- parax-visual-target: ${EMPTY} -->
`;
        expect(checkCaseVisualTargets(malformed, [READY])).toEqual([
            `Visual target marker appears outside a CASE scenario: ${CHECKOUT}`,
            "S1 contains more than one visual target marker",
        ]);
    });

    test("keeps plans without approved images on the normal CASE path", () => {
        const plain = `### S1: API response
Given a resource does not exist
When the client requests it
Then the API returns HTTP 404
`;
        expect(extractCaseVisualTargets(plain)).toEqual([]);
        expect(checkCaseVisualTargets(plain, [])).toEqual([]);
    });

    test("keeps a list example from satisfying approved image coverage", () => {
        const example = ["10. ~~~", `    <!-- parax-visual-target: ${READY} -->`, "    ~~~"].join("\n");
        const content = WITH_TARGETS.replace(`<!-- parax-visual-target: ${READY} -->`, example);
        expect(checkCaseVisualTargets(content, [READY, EMPTY])).toEqual([`Approved visual target has no CASE scenario: ${READY}`]);
    });

    test("ignores example headings and markers in fences and doc strings", () => {
        for (const [open, close] of [['"""', '"""'], ['"""json', '"""'], ['""" json', '"""'], ['"""text/plain; charset="utf-8"', '"""'], ["```", "```"], ["~~~~", "~~~~"]]) {
            const example = [open, "### S7: Example", `<!-- parax-visual-target: ${CHECKOUT} -->`, close];
            const content = WITH_TARGETS.replace("When the data finishes loading", [...example, "When the data finishes loading"].join("\n"));
            expect(checkCaseVisualTargets(content, [READY, EMPTY])).toEqual([]);
            expect(checkCaseVisualTargets(content, [READY, EMPTY, CHECKOUT])).toEqual([`Approved visual target has no CASE scenario: ${CHECKOUT}`]);
        }
    });
});
