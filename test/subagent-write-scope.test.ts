/**
 * @fileoverview ship 派出去的子代理，各自**能写什么**必须说清且不自相矛盾。
 *
 * ## 起因：test-coverage 那份提示词自己跟自己打架
 *
 * `skills/ship/sections/test-coverage.md` 发给子代理的那段提示词里，开头写
 * `Do not commit or push — report only`，而正文第 5 步写
 * `pass → commit as \`test: coverage for {feature}\``、
 * REGRESSION RULE 又写 `write the regression test immediately … Commit as \`test: …\``。
 * **同一份提示词里三处冲突**：照前半做，真回归不补测试；照后半做，子代理在 ship
 * 流程里擅自提交，而 ship 的提交是要切成可二分的块的。
 *
 * 判定哪边错：这个子代理**本来就要生成测试、跑测试、失败还原**（第 5 步），
 * 它必须能写文件。所以错的是开头那句 —— 它是从只审不写的
 * `plan-completion.md`（"Do not commit, push, or edit anything — report only"）
 * 复制过来的，粘到了一个会写文件的子代理上。已改成写明实际权限。
 *
 * ## 这一组守什么
 *
 * ship 有多个子代理，权限**不一样**：审计型只读、生成型可写测试。
 * 这里逐份钉住「它的提示词有没有把自己的权限说清、有没有跟正文打架」。
 *
 * ## 不证明什么
 *
 * 只证明散文说清了。**不证明运行时子代理真守规矩** —— 那要真跑，属另一层
 * （`test/skill-e2e-ship-subagent-steps.test.ts` 管那一层）。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/** 「不许提交」类的措辞。子代理提示词里出现它，就不该同时出现提交指令。 */
const FORBIDS_COMMIT = /Do not commit[^.\n]*\breport only\b|never commit/i;
/** 「去提交」类的指令。 */
const ORDERS_COMMIT = /\bcommit as `?test:|\bCommit as `?test:/;

describe("ship 子代理的写入权限：说清楚，且不自相矛盾", () => {
    test("★ test-coverage：会写测试的子代理，不许再写「report only」", () => {
        // 这条是本组的起因。前后同时出现 = 子代理照哪半都能说自己守了指令。
        const t = read("skills/ship/sections/test-coverage.md");
        expect(ORDERS_COMMIT.test(t), "正文里没有提交测试的指令了？那这条守卫的前提变了")
            .toBe(true);
        expect(FORBIDS_COMMIT.test(t),
            "提示词同时写着「不许提交/只报告」与「提交测试」—— 自相矛盾，子代理照哪半都行")
            .toBe(false);
    });

    test("★ test-coverage：必须写明能写什么、不能写什么", () => {
        const t = read("skills/ship/sections/test-coverage.md");
        expect(t, "没写明只能建/提交测试文件").toMatch(/create and commit test files only/i);
        expect(t, "没禁掉 push").toMatch(/[Nn]ever push/);
        expect(t, "没禁掉改非测试文件").toMatch(/never edit non-test files/i);
    });

    test("★ plan-completion：只审不写的子代理，必须保持 report only", () => {
        // 反面样本:这一份**应该**有 report only。若它哪天也被改成可写，
        // 计划完成度审计就会开始改计划，那是另一个方向的事故。
        const t = read("skills/ship/sections/plan-completion.md");
        expect(FORBIDS_COMMIT.test(t), "只审不写的子代理丢了「report only」").toBe(true);
        expect(ORDERS_COMMIT.test(t), "只审不写的子代理里出现了提交指令").toBe(false);
    });

    test("★ 模板与产物一致 —— 只改产物不改模板会被构建覆盖", () => {
        const tmpl = read("skills/ship/sections/test-coverage.md.tmpl");
        expect(tmpl, "模板里没有实际权限那句").toMatch(/create and commit test files only/i);
        expect(FORBIDS_COMMIT.test(tmpl), "模板里还留着 report only").toBe(false);
    });
});
