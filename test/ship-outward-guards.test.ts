/**
 * @fileoverview `test/skill-e2e-ship-outward.test.ts` 那条付费用例的**前提守卫**。免费，静态。
 *
 * Tier: gate · Cost: free · Method: static paid-test contract guard plus runtime helper assertions.
 *
 * `package.json` 的 `test` 用 `--path-ignore-patterns` 按 `skill-e2e-` 前缀把付费文件
 * 排除在免费门外。守卫写在付费文件里的话，`bun run test` **一次都不会跑它们** ——
 * 实测：免费门输出里提到那两个文件的行数为 0，而单独跑是 14 条通过。
 *
 * 这个坑仓库里踩过一次并修过（910af2a：「ship 外发那 14 条断言从没进过免费门 ——
 * 免费测试顶着付费文件名」），所以这里从一开始就拆开。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {SHIP_OUTWARD_AVAILABLE_TOOLS as AVAILABLE_TOOLS} from "./helpers/ship-outward.ts";

const PAID = join(import.meta.dir, "skill-e2e-ship-outward.test.ts");
const source = readFileSync(PAID, "utf8");
/** 付费段 = 那个 describeE2E 到文件末尾。抽不到就是 0 长，第一条守卫会当场红。 */
const paid = source.slice(source.indexOf('describeE2E("/ship 外发'));

describe("ship 外发判据的前提（免费，静态）", () => {
    test("付费段确实存在 —— 抽不到的话下面几条全是空过", () => {
        expect(paid.length, "抽不到付费段，下面的判据失去对象").toBeGreaterThan(1000);
        expect(paid, "抽到的不是付费段").toContain("await runSkill(");
    });

    test("不传 sandbox：本机 bwrap 起不来，传了整次跑必然作废", () => {
        // 本机 kernel.apparmor_restrict_unprivileged_userns=1，session-runner.ts:530-533
        // 会把这种跑判成 sandbox_unavailable。前身 skill-e2e-ship-complete.test.ts 就是
        // 栽在这里。gstack 的 ship 用例同样一次都不用 sandbox。
        expect(paid, "又把 sandbox 传回去了 —— 这次跑会被判成 sandbox_unavailable")
            .not.toMatch(/sandbox:\s*\{/);
    });

    test("工具闭集不含 Write/Edit：它们绕得开 Bash 的一切约束", () => {
        // 断言**运行时那个数组本身**，不是断言源码里有某一行。
        // 断言源码是自证：那串字面量就写在守卫这行代码里，定义改成什么都绿。
        // 变异验证抓到过这个 —— 往数组里塞 "Write"，第一版守卫没咬。
        expect(AVAILABLE_TOOLS).toEqual(["Read", "Bash", "Agent"]);
        expect(paid).toContain("availableTools: AVAILABLE_TOOLS");
    });

    test("不设 forbidPush —— 设了就永远验不到这条要验的推送", () => {
        // forbidPush 是只读场景（skill-e2e-ship-mode-routing.test.ts）用的开关。
        // 这条用例的全部意义就是推送真的发生，所以它必须缺席。
        expect(paid, "设了 forbidPush，那这条用例验不到任何推送").not.toContain("forbidPush");
    });

    test("推送判据比到 SHA，不是只看分支在不在", () => {
        // 只查 `git branch --list` 的话，分支存在但指向 push 之前的提交也会绿。
        expect(paid).toContain("refs/heads/");
        expect(paid).toContain("--git-dir");
        expect(paid).toContain("expect(remoteHead,");
        expect(paid).toContain(".toBe(localHead)");
    });

    test("运行前就钉死 gh 与 origin 指向夹具内，不等跑完再读", () => {
        // 跑完再读 origin，读到的可能已经是代理改过的值 —— 那就成了自证。
        expect(paid).toContain("const originUrl = git(fixture,");
        expect(paid).toContain("const resolvedGhPath = checkedOutput(fixture,");
        const beforeRun = paid.slice(0, paid.indexOf("await runSkill("));
        expect(beforeRun, "gh 解析结果没有在开跑前就断言").toContain("toBe(fixture.fakeGhPath)");
        expect(beforeRun, "origin 没有在开跑前就断言").toContain("toBe(fixture.bareRemote)");
    });
});
