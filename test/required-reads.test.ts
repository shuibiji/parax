/**
 * @fileoverview 「该读的分段真读了没有」—— 用手造的工具调用记录验这件事本身。
 *
 * ## 此前的状态:两半都在,从没接上
 *
 * - `CARVE_GUARDS[*].requiredReads`（`test/helpers/skill-coverage-registry.ts:199`）
 *   登记了每个分段技能至少必须成功 Read 的分段,共 4 条。
 * - 查它的那段（`test/helpers/carve-guard-checks.ts:231-238`）只验**登记表自己
 *   前后一致**:字段非空、列的文件属于 `expectedSections`。
 *   **它验的是「表填了没有」,不是「跑的时候读了没有」。**
 * - 真验「读了没有」的只有付费用例,而且每个各自硬写一份名单:
 *   `skill-e2e-ship-section-loading.test.ts` 曾有自己的 `REQUIRED_SECTIONS`,
 *   与 `CARVE_GUARDS.ship.requiredReads` 逐字重复,互不对账。
 *
 * 于是往登记表里加一条 `requiredReads`,没有任何东西保证真有测试在验它;
 * 反过来付费用例里的名字漂了,登记表也不知道。**两处都会静默失效。**
 *
 * ## 这份验什么
 *
 * 手造转录喂真提取逻辑（免费,不跑代理）,钉住三件:漏读能被发现、读失败不算读到、
 * 读了同名的别处文件不算数。再加一条对账:每条 `requiredReads` 都有付费用例在验,
 * 且那些付费用例是从登记表取的名单,不是自己抄一份。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";
import type {ToolCallLike} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读源码,但**先把 import 行剔掉**。
 *
 * 第一版没剔:判据是"文件里出现过 CARVE_GUARDS 这个词",而 `import {CARVE_GUARDS}`
 * 那行本身就有这个词——于是把用法改回硬写名单,守卫照样绿。变异实测当场抓到,
 * 两条都是死守卫。要查的是**用法**,不是**出现过**。
 */
function bodyOf(file: string): string {
    return readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .filter((l) => !/^\s*(import\b|\s*from\s")/.test(l) && !/^\s*[A-Za-z{},*\s]+\}\s*$/.test(l))
        .join("\n");
}

/** 手造一次成功的分段 Read。路径前缀随便给——判据只认 `/sections/<名>.md`。 */
function readCall(path: string, status: "success" | "error" = "success"): ToolCallLike {
    return {tool: "Read", input: {file_path: path}, resultStatus: status};
}

const SECT = "/tmp/fx-abc123/skills/ship/sections";

describe("★ 漏读必须被发现（手造记录喂真逻辑）", () => {
    test("★ 全读了 → 没有漏的", () => {
        const t = {toolCalls: [readCall(`${SECT}/tests.md`), readCall(`${SECT}/test-coverage.md`)]};
        expect(missingRequiredReads(t, ["tests.md", "test-coverage.md"])).toEqual([]);
    });

    test("★ 漏一个 → 正好报那一个", () => {
        const t = {toolCalls: [readCall(`${SECT}/tests.md`)]};
        expect(missingRequiredReads(t, ["tests.md", "test-coverage.md"]))
            .toEqual(["test-coverage.md"]);
    });

    test("★ 一个没读 → 全报", () => {
        expect(missingRequiredReads({toolCalls: []}, ["tests.md", "test-coverage.md"]))
            .toEqual(["tests.md", "test-coverage.md"]);
    });

    test("★ Read 报错不算读到 —— 发起过 ≠ 读到了", () => {
        // 这条是分水岭:只看"有没有发起 Read"的实现会在这里放行,
        // 而文件不存在 / 权限不足时代理确实发起了 Read 却什么也没拿到。
        const t = {toolCalls: [readCall(`${SECT}/tests.md`, "error")]};
        expect(missingRequiredReads(t, ["tests.md"])).toEqual(["tests.md"]);
    });

    test("★ 读了同名的别处文件不算数", () => {
        // sections/ 之外的同名文件（如技能根目录下的 tests.md）不是那一段。
        const t = {toolCalls: [readCall("/tmp/fx-abc123/skills/ship/tests.md")]};
        expect(missingRequiredReads(t, ["tests.md"])).toEqual(["tests.md"]);
    });

    test("★ 读了多余的分段不影响判断", () => {
        const t = {toolCalls: [
            readCall(`${SECT}/changelog.md`),
            readCall(`${SECT}/tests.md`),
            readCall(`${SECT}/pr-body.md`),
        ]};
        expect(missingRequiredReads(t, ["tests.md"])).toEqual([]);
    });
});

describe("★ 登记表 ↔ 付费用例，对账", () => {
    /**
     * 每条 `requiredReads` 归哪个付费文件验。**手工登记,不按文件名猜** ——
     * `behavioral: "external"` 的条目自带 `externalTest`,其余按 scenario 归属。
     */
    const VERIFIED_BY: Readonly<Record<string, string>> = {
        "design-consultation": "test/skill-e2e-design-consultation.test.ts",
        "design-shotgun": "test/skill-e2e-design-shotgun.test.ts",
        "design-html": "test/skill-e2e-design-html.test.ts",
        "design-review": "test/skill-e2e-design-review.test.ts",
        plan: "test/skill-e2e-main-workflows.test.ts",
        "plan-review": "test/skill-e2e-main-workflows.test.ts",
        "plan-design-review": "test/skill-e2e-main-workflows.test.ts",
        "plan-eng-review": "test/skill-e2e-main-workflows.test.ts",
        qa: "test/skill-e2e-qa.test.ts",
        "qa-only": "test/skill-e2e-qa.test.ts",
        ship: "test/skill-e2e-ship-section-loading.test.ts",
    };

    test("★ 每个有 requiredReads 的技能都登记了归谁验", () => {
        const unassigned = Object.keys(CARVE_GUARDS).filter((s) => !VERIFIED_BY[s]);
        expect(
            unassigned,
            `这些技能有 requiredReads 但没登记归谁验:${unassigned.join(", ")}\n` +
            "新加分段技能时要一起登记,否则它的 requiredReads 永远没人验",
        ).toEqual([]);
    });

    test("★ external 条目的 externalTest 必须与归属一致", () => {
        const conflicts: string[] = [];
        for (const [skill, g] of Object.entries(CARVE_GUARDS)) {
            if (g.behavioral === "external" && g.externalTest && g.externalTest !== VERIFIED_BY[skill]) {
                conflicts.push(`${skill}: 登记表说 ${g.externalTest}，这里说 ${VERIFIED_BY[skill]}`);
            }
        }
        expect(conflicts).toEqual([]);
    });

    test("★ 付费用例必须从登记表取名单，不许自己抄一份", () => {
        // 抄一份就会漂:ship 那份 REQUIRED_SECTIONS 与登记表逐字重复了很久,
        // 谁改一边都不会红。判据是"这个文件引用了登记表",不是"名字对得上"——
        // 名字对得上只说明此刻没漂,说明不了以后不漂。
        const offenders: string[] = [];
        for (const file of new Set(Object.values(VERIFIED_BY))) {
            if (!/CARVE_GUARDS\[/.test(bodyOf(file))) { offenders.push(file); }
        }
        expect(
            offenders,
            `这些付费用例没引用 CARVE_GUARDS，说明它手里那份必读名单是抄的:\n  ${offenders.join("\n  ")}`,
        ).toEqual([]);
    });

    test("★ 付费用例必须真的调 missingRequiredReads 去判", () => {
        // 引用了登记表但不拿它判,等于摆设。
        const offenders: string[] = [];
        for (const file of new Set(Object.values(VERIFIED_BY))) {
            if (!/missingRequiredReads\(/.test(bodyOf(file))) { offenders.push(file); }
        }
        expect(offenders).toEqual([]);
    });
});
