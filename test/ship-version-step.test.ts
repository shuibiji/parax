/**
 * @fileoverview ship 版本号那一步的接线守卫。
 *
 * 挡三类静默失效,每一类都真实发生过:
 * ① 步骤里让代理存大写的等级,而 CLI 只认小写 —— 命令又带着 2>/dev/null,
 *    于是被拒的参数看起来跟"离线"一模一样,队列检查静默不跑。
 * ② 命令用一个从没赋值的变量 —— 而 CLI 对空的 --current-version 不报错(exit 0,
 *    自己回去读 origin/base 的 VERSION),所以这种错连重跑都暴露不出来。
 * ③ 步骤号写死在共用段里 —— 那段同时渲进 review 和 ship,写死一方的号,另一方
 *    就会被指到自己压根没有的步骤上去。
 *
 * 前两条断言在渲染产物上(代理读到的就是它);第三条连"新消费方没登记要抛错"
 * 一起验。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewParallelChecklists} from "../scripts/generators/gen-review-parallel-checklists";

const ROOT = join(import.meta.dir, "..");
const ship = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");

/** 取版本号那一步的正文,断言只针对它,不被别处同名词干扰。 */
function versionStep(): string {
    const from = ship.indexOf("## Step 12: Version bump");
    expect(from).toBeGreaterThan(-1);
    const to = ship.indexOf("\n## ", from + 10);
    return ship.slice(from, to > -1 ? to : undefined);
}

describe("ship 版本号步骤", () => {
    test("等级标签是小写 —— 代理照抄标签就是要传给 CLI 的值", () => {
        const step = versionStep();
        // 失败形态是标签本身大写(**MICRO**),代理照抄就被 CLI 拒。
        // `MAJOR.MINOR.PATCH.MICRO` 是版本号格式说明,不是等级值,不在此列。
        for (const level of ["MICRO", "PATCH", "MINOR", "MAJOR"]) {
            expect(step, `**${level}** 大写标签会被照抄成 CLI 拒收的值`)
                .not.toContain(`**${level}**`);
        }
        for (const level of ["micro", "patch", "minor", "major"]) {
            expect(step).toContain(`\`${level}\``);
        }
    });

    test("传给队列工具的版本变量,在同一步里真被赋值过", () => {
        const step = versionStep();
        const passed = step.match(/--current-version "\$(\w+)"/);
        expect(passed, "找不到 --current-version 的参数").not.toBeNull();
        const name = passed![1];
        // 赋值必须是 shell 语句,不能只在散文里说"它等于什么"——那正是原来的 bug。
        expect(step, `$${name} 传出去了但这一步没有 ${name}= 赋值`)
            .toContain(`${name}="$`);
    });

    test("用法错(exit 2)不被当成离线", () => {
        const step = versionStep();
        expect(step).toContain("-eq 2");
        expect(step).toMatch(/usage error/i);
    });
});

describe("共用清单段的步骤号", () => {
    test("两个消费方各拿自己的号,不串门", () => {
        const forReview = genReviewParallelChecklists("review");
        const forShip = genReviewParallelChecklists("ship");
        expect(forReview).toContain("Step 2.3");
        expect(forShip).not.toContain("Step 2.3");
        expect(forShip).toContain("Step 9 item");
        expect(forReview).not.toContain("Step 9 item");
    });

    test("没登记的消费方构建期抛错,而不是静默拿 review 的号", () => {
        expect(() => genReviewParallelChecklists("implement")).toThrow(/unregistered skill/);
    });

    test("ship 渲染产物里不把 review 的步骤号当成自己的", () => {
        const preMerge = readFileSync(join(ROOT, "skills/ship/sections/pre-merge-review.md"), "utf8");
        // 带归属的交叉引用是对的("/review reads at its Step 2.3");
        // 错的是把它当自己的步骤用,原来的两处就是 "pass (Step 2.3) covers" 这种。
        for (const line of preMerge.split("\n")) {
            if (!line.includes("Step 2.3")) continue;
            expect(line, `这行把 review 的步骤号当自己的用了: ${line.trim()}`)
                .toMatch(/\/review/);
        }
    });
});
