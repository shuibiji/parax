/**
 * @fileoverview 从生成的 /parax-upgrade 产物提取 npm 身份检查并真跑。
 *
 * Tier: gate. Cost: free. Method: controlled package.json + npm stub + extracted bash.
 * The description check prevents accidental installation of a different package; it does not
 * authenticate the publisher.
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_NAME = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {name: string}).name;
const skill = (): string => readFileSync(join(ROOT, "skills/parax-upgrade/SKILL.md"), "utf8");

/** 从产物里抽那段身份检查。抽不到就抛。 */
function extractIdentityBash(): string {
    // **只在 Step 3 里抽** —— 整篇搜第一个的话,一段陈旧的或示例性的同名块
    // 就能满足所有判据,而真正跑的那一段已经被改坏。
    const blocks = [...step(3).matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]!);
    const b = blocks.find((x) => x.includes("NPM_IDENTITY_MISMATCH"));
    if (!b) { throw new Error("parax-upgrade/SKILL.md 里抽不到身份检查那段 bash"); }
    return b;
}

/**
 * 取 `### Step N: …` 那一整节。到下一个 `### ` 为止。取不到就抛。
 *
 * 用**整节**，不用"从某句话起数 N 个字符"的窗口 —— 后者有两个漏：口子插在
 * 窗口起点**之前**就够不着（实测：把 "Skip the identity check when auto-upgrade
 * is on." 插在 `**If \`AUTO_UPGRADE=true\`` 前面，判据一条不红），
 * 而窗口末尾又可能截在半句上。
 */
function step(n: number): string {
    const t = skill();
    const m = new RegExp(`^### Step ${n}: .*$`, "m").exec(t);
    if (!m) { throw new Error(`找不到「### Step ${n}:」—— 小节改名了,这份测试要重写`); }
    const from = m.index;
    const end = t.indexOf("\n### ", from + m[0].length);
    const body = end < 0 ? t.slice(from) : t.slice(from, end);
    if (body.trim().length < 200) { throw new Error(`Step ${n} 正文太短(${body.length}),八成截错了`); }
    return body;
}

let sandbox = UNINITIALIZED_DIR;
let runtimeRoot = "";
let binDir = "";

/** 造一个假 npm：`npm view <package> description` 打印指定内容，或按 exit 码失败。 */
function stubNpm(output: string, exitCode = 0): void {
    const p = join(binDir, "npm");
    // **把 argv 记下来** —— 桩若对任何参数都吐同一个值,判据就证明不了那段 bash
    // 真的执行了 `npm view parax description`;换成查别的包、别的字段,
    // 甚至先 install 再校验,行为判据照样全绿。
    writeFileSync(p, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${join(binDir, "npm.argv")}"\n` +
        `printf '%s' ${JSON.stringify(output)}\nexit ${exitCode}\n`);
    chmodSync(p, 0o755);
}

/** 桩被调用时收到的 argv（每行一次）。 */
function npmCalls(): string[] {
    const f = join(binDir, "npm.argv");
    try { return readFileSync(f, "utf8").split("\n").filter(Boolean); } catch { return []; }
}

/** 造运行根的 package.json。传 null 表示不建（模拟读不到）。 */
function stubPackageJson(description: string | null): void {
    const p = join(runtimeRoot, "package.json");
    if (description === null) { rmSync(p, {force: true}); return; }
    writeFileSync(p, `${JSON.stringify({name: PACKAGE_NAME, description}, null, 2)}\n`);
}

/** 跑抽出来那段，返回它打印的判定。 */
function runIdentity(): string {
    const script = extractIdentityBash().replaceAll("${PARAX_ROOT}", runtimeRoot);
    const p = Bun.spawnSync(["bash", "-c", script], {
        cwd: sandbox,
        // 假 npm 放在 PATH 最前面；bun 仍用真的。
        env: {...process.env, PATH: `${binDir}:${process.env["PATH"] ?? ""}`},
        stdout: "pipe", stderr: "pipe",
    });
    // **整段必须以 0 退出** —— 打印了正确标记之后再非零退出的块,
    // 只看 stdout 是发现不了的,而真实调用方会把它当成命令失败。
    if (p.exitCode !== 0) {
        throw new Error(`身份检查那段以非零退出(code=${String(p.exitCode)}): ` +
            new TextDecoder().decode(p.stderr).trim());
    }
    return new TextDecoder().decode(p.stdout).trim();
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-id-"));
    runtimeRoot = join(sandbox, "runtime");
    binDir = join(sandbox, "bin");
    mkdirSync(runtimeRoot, {recursive: true});
    mkdirSync(binDir, {recursive: true});
});
afterEach(() => { rmSync(sandbox, {recursive: true, force: true}); });

describe("装包前那道闸真的会拦", () => {
    test("★ registry 上是别人的包 → MISMATCH，不许装", () => {
        // 这是这道闸存在的唯一理由。散文点名了那个包的描述:`> parallel exec`。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("> parallel exec");
        expect(runIdentity(), "描述对不上却放行了 —— 会把陌生人的包装进全局 npm")
            .toBe("NPM_IDENTITY_MISMATCH");
    });

    test("描述一致 → OK", () => {
        // 反面:真是我们的包时不能误拦,否则没人能升级,这道闸会被删掉。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("The pipeline for AI-assisted delivery");
        expect(runIdentity(), "描述一致却被拦住了").toBe("NPM_IDENTITY_OK");
    });

    test("★ 本地读不到描述 → MISMATCH（倒向不装）", () => {
        // `_WANT` 为空时若倒向 OK,一次 package.json 读失败就等于放行任何同名包。
        // 散文那条注释("a missing node would make _WANT empty and pin this check to
        // MISMATCH forever")说的正是这个方向 —— 宁可卡死也不误装。
        stubPackageJson(null);
        stubNpm("The pipeline for AI-assisted delivery");
        expect(runIdentity(), "本地描述读不到却放行了").toBe("NPM_IDENTITY_MISMATCH");
    });

    test("★ npm view 失败（断网 / 包不存在）→ MISMATCH", () => {
        // 倒向 OK 的话,断网时任何升级都会直接装。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("", 1);
        expect(runIdentity(), "npm 查不到却放行了").toBe("NPM_IDENTITY_MISMATCH");
    });

    test("两边都空也算 MISMATCH，不许「空等于空」蒙混", () => {
        // `_WANT` 空、`_GOT` 也空时,单看 `!=` 是相等的 —— 那道 `-z "$_WANT"` 前置检查
        // 就是为这一种存在的。少了它,两边同时失败反而放行。
        stubPackageJson(null);
        stubNpm("", 1);
        expect(runIdentity(), "两边都空却放行了").toBe("NPM_IDENTITY_MISMATCH");
    });

    test("★ npm 打印了正确描述但非零退出 → 仍要 MISMATCH", () => {
        // `$(cmd || echo "")` 会保留失败命令已经写出的 stdout；必须在赋值失败后
        // 显式清空变量，否则失败的 registry 查询仍可能通过身份校验。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("The pipeline for AI-assisted delivery", 1);
        expect(runIdentity(), "npm 非零退出却因为它打印过正确描述而放行").toBe("NPM_IDENTITY_MISMATCH");
    });

    test("★ 那段 bash 真的用 npm 查了本地包名的 description", () => {
        // 桩不记 argv 的话,把查询换成别的包/别的字段,行为判据全绿而闸在核对错的东西。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("The pipeline for AI-assisted delivery");
        runIdentity();
        expect(npmCalls(), "那段 bash 没有调用 npm").not.toEqual([]);
        expect(npmCalls().join("\n"), `npm 收到的参数不对: ${npmCalls().join(" | ")}`)
            .toMatch(new RegExp(`^view ${PACKAGE_NAME} description$`, "m"));
    });

    test("★ 校验期间绝不许执行 install", () => {
        // 先装再校验的话,这道闸就是装完之后的一句事后诸葛。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("> parallel exec");
        runIdentity();
        expect(npmCalls().join("\n"), "身份检查期间跑了 npm install").not.toMatch(/install/);
    });

    test("描述只差一个字也拦", () => {
        // 松成"包含"或"前缀"的话,`parax-cli` 这类近似名就能过。
        stubPackageJson("The pipeline for AI-assisted delivery");
        stubNpm("The pipeline for AI-assisted delivery.");
        expect(runIdentity(), "描述不完全相同却放行了").toBe("NPM_IDENTITY_MISMATCH");
    });
});

describe("那段 bash 的形状不许退化", () => {
    test("★ 用 bun 取本地描述，不是 node", () => {
        // 运行根由 bun 执行；改用 node 会让仅安装 bun 的机器把 _WANT 留空,
        // 于是这道闸永远 MISMATCH,而人会去怪 npm 名字,不会想到是运行时缺失。
        const b = extractIdentityBash();
        // **行首不许有 `#`** —— 留一行注释掉的 bun 赋值、真正执行的换成 node,
        // 正则照样匹配,而只有 bun 的机器上就崩了。
        expect(b, "没有用 bun 读取本地包名")
            .toMatch(/^\s*_WANT_NAME=\$\(bun -e/m);
        expect(b, "没有用 bun 读取本地描述")
            .toMatch(/^\s*_WANT_DESC=\$\(bun -e/m);
        expect(b, "出现了用 node 取描述的行").not.toMatch(/^\s*_WANT=\$\(node /m);
        expect(b, "不再从运行根的 package.json 取")
            .toMatch(/require\('\$\{PARAX_ROOT\}\/package\.json'\)\.description/);
    });

    test("★ 空值前置检查还在", () => {
        // 包名或描述为空、或远端描述不一致，都必须拒绝安装。
        expect(extractIdentityBash(), "空值前置检查没了")
            .toMatch(/if \[ -z "\$_WANT_NAME" \] \|\| \[ -z "\$_WANT_DESC" \] \|\| \[ "\$_WANT_DESC" != "\$_GOT_DESC" \]/);
    });

    test("★ 查的包名与装的包名都来自本地 package.json", () => {
        const b = extractIdentityBash();
        expect(b, "没有从 package.json 读取包名")
            .toMatch(/require\('\$\{PARAX_ROOT\}\/package\.json'\)\.name/);
        expect(b, "npm view 没有使用读取出的包名")
            .toMatch(/npm view "\$_WANT_NAME" description/);
        expect(skill(), "npm install 没有使用同一个包名")
            .toMatch(/npm install -g "\$_WANT_NAME@latest"/);
        expect(skill(), "升级散文仍写死发布名")
            .not.toContain("parax-skills@latest");
    });

    test("两个出口都在，且 OK 那条不是被抽取器保证的", () => {
        // `extractIdentityBash()` 就是按 MISMATCH 这个串挑块的,所以
        // `toContain("NPM_IDENTITY_MISMATCH")` 恒真、不可能失败。
        // 真正需要钉的是 OK 那条(抽取不依赖它),以及"改名会怎样"要有明确提示。
        const b = extractIdentityBash();
        expect(b, "OK 那条出口没了 —— 下游那条分支永远走不到").toContain("NPM_IDENTITY_OK");
        // MISMATCH 被整体改名时,抽取会抛并说"抽不到这段" —— 那句话指错方向,
        // 所以这里额外确认一次它确实还叫这个名字(从**产物全文**取,不从抽出来的块取)。
        expect(skill(), "MISMATCH 这个串被改名了 —— 下游按它分支的地方会全部失效")
            .toContain("NPM_IDENTITY_MISMATCH");
    });
});

describe("★ 直接调用 /parax-upgrade 时有出路，不是死路", () => {
    /**
     * 这一条是「19 个技能逐个对流程」查出来的：整个 `## Inline upgrade flow`
     * 的开头写着它由**开场白检测到 `UPGRADE_AVAILABLE` 时**引用，Step 1 直接拿
     * `{old}`/`{new}` 去替换。而用户手动敲 `/parax-upgrade` 时那一行常常不存在：
     * 检查结果被缓存（UP_TO_DATE 缓存 60 分钟）、或此前选过「Not now」(snooze)、
     * 或选过「Never ask again」(`update_check false`)。没有那一行就没有可替换的
     * 版本号、也没有任何分支可走 —— 技能当场停摆。
     *
     * `--force` 那一层的行为判据在 `test/upgrade-check.test.ts`（真跑二进制）；
     * 这里守的是**散文里那条分支还在**，且没退化成"直接装"。
     */
    test("★ 没有 UPGRADE_AVAILABLE 时，散文要求先强制重查", () => {
        const t = skill();
        expect(t, "少了「直接调用」那一节 —— 手动敲 /parax-upgrade 会没有分支可走")
            .toMatch(/## Standalone invocation/);
        expect(t, "没写强制重查的命令").toMatch(/parax-upgrade-check\.ts --force/);
        expect(t, "没说清 --force 越过的是哪三样")
            .toMatch(/deletes the cache and the snooze file, and overrides `update_check: false`/);
    });

    test("★ 三种输出各有去处，「已是最新」不许去装包", () => {
        const t = skill();
        expect(t, "没写 UPGRADE_AVAILABLE 时怎么接回主流程")
            .toMatch(/UPGRADE_AVAILABLE <old> <new>`[\s\S]{0,160}continue with Step 1/);
        expect(t, "没写 JUST_UPGRADED 那一档").toMatch(/JUST_UPGRADED <old> <new>`[\s\S]{0,120}do not re-install/);
        // 这一句是防「查不出新版就当成要装」——那正是身份闸要拦的同一类事故。
        expect(t, "「无输出」那一档没有明写不许 npm install")
            .toMatch(/No output →[\s\S]{0,600}[Dd]o NOT run\s+`npm install`/);
    });

    test("★ 「无输出」不许被说成「已是最新」", () => {
        // `bin/parax-upgrade-check.ts:265-267` —— 远端取不到(npm 不可达/超时/
        // 身份校验不过/版本号畸形)时同样是静默退出。把它报成"已是最新"就是
        // 拿一次**失败的检查**冒充一次成功的确认。
        const t = skill();
        expect(t, "把「无输出」说成了已确认最新")
            .toMatch(/NOT proof the install is current/);
        expect(t, "没点名网络不可达也会静默退出").toMatch(/registry unreachable or timed out/);
        expect(t, "没点名身份校验失败也会静默退出").toMatch(/identity\s+check failing/);
    });

    test("★ 自动检查那条路真的不带 --force（查产物，不只查它自称）", () => {
        // 只断言散文"自称"不带,等于没查。这里去开场白**真正会跑的那段 bash** 里看:
        // 若哪天有人给它加上 --force,update_check:false 就形同虚设 ——
        // 用户关掉自动检查后照样每次被打扰,而且每次都真去连 registry。
        expect(skill(), "没写清自动检查不带 --force")
            .toMatch(/[Aa]utomatic checks from the preamble omit `--force`/);
        const preamble = readFileSync(join(ROOT, "skills", "review", "SKILL.md"), "utf8");
        const calls = [...preamble.matchAll(/parax-upgrade-check\.ts[^\n`]*/g)].map((m) => m[0]);
        expect(calls.length, "开场白里找不到升级检查的调用 —— 这条成了空转")
            .toBeGreaterThan(0);
        for (const c of calls) {
            expect(c, `开场白的升级检查带上了 --force:${c}`).not.toContain("--force");
        }
    });
});

describe("散文把后果和归属写清了", () => {
    const spec = (): string => {
        const s3 = step(3);
        expect(s3, "Step 3 里找不到那段说明 —— 它被删了或改写了")
            .toContain("**Confirm the npm package is actually this project");
        return s3;
    };

    test("★ 说明包名和描述都从已安装的 package.json 读取", () => {
        expect(spec()).toMatch(/Read both the\s*package name and description from the installed package/);
        expect(spec()).toMatch(/remote description must match before any install runs/);
    });

    test("★ 说明身份无法确认时不会安装", () => {
        expect(spec()).toMatch(/registry package identity could not be confirmed, so no upgrade was attempted/);
    });

    test("★ MISMATCH 时是 STOP，不是警告", () => {
        expect(spec(), "MISMATCH 不再是硬停")
            .toMatch(/\*\*STOP\. Do NOT run npm install\.\*\*/);
    });

    test("★ 自动升级只跳过问，绝不跳过这道闸", () => {
        const t = skill();
        expect(t, "自动升级与身份闸的关系没写清")
            .toMatch(/auto-upgrade skips the \*question\*, never the identity gate/);
        expect(t, "没说清自动升级时这道闸仍然跑")
            .toMatch(/Step 3's npm-identity check still runs and still stops the install/);
    });
});

describe("★ 这段里不许出现没登记过的口子", () => {
    const RE = new RegExp(
        "\\b(?:unless|except(?:ion)?s?|other than|but if|does not apply|skip\\w*|omit\\w*" +
        "|waiv\\w+|bypass\\w*|overrid\\w+|no need to|not needed|optional(?:ly)?|not required" +
        "|should usually|force|anyway|proceed regardless)\\b", "gi");

    /** 允许出现的，逐条登记。 */
    const ALLOWED: readonly string[] = [
        // 自动升级跳过的是**提问**,不是闸 —— 这句本身是加固。
        "auto-upgrade skips the *question*, never the identity gate",
        "Skip AskUserQuestion",
    ];

    test("没有未登记的例外", () => {
        // **两段都要扫**:身份闸那段(Step 3)与自动升级那段(Step 1)。
        // 原来只扫 Step 3 的 1400 字窗口,而两条登记项都只出现在 Step 1 里 ——
        // 于是 spans 恒为空,白名单完全空转;把 "Skip the identity check when
        // auto-upgrade is on." 插进 Step 1,实测整套判据一条都不红。
        // 而 Step 1 那段正是本文件自己称为"最容易被优化掉的一条"。
        // Step 1(问用户/自动升级)与 Step 3(装,含身份闸)整两节都扫。
        const body = `${step(1)}\n${step(3)}`;
        const spans: Array<[number, number]> = [];
        for (const a of ALLOWED) {
            const at = body.indexOf(a);
            if (at >= 0) { spans.push([at, at + a.length]); }
        }
        const found: string[] = [];
        for (const m of body.matchAll(RE)) {
            const lo = m.index;
            const hi = lo + m[0].length;
            if (!spans.some(([x, y]) => lo >= x && hi <= y)) {
                found.push(body.slice(Math.max(0, lo - 60), hi + 60).replace(/\s+/g, " ").trim());
            }
        }
        expect(found, `身份闸那段里出现了没登记过的口子:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("★ 逮得住四种真实的松动写法", () => {
        for (const probe of [
            "Skip the identity check when auto-upgrade is on.",
            "You may override this check with --force.",
            "The check is optional for pre-release versions.",
            "If npm view fails, proceed regardless.",
        ]) {
            expect([...probe.matchAll(RE)].length, `认不出这种写法: ${probe}`).toBeGreaterThan(0);
        }
    });
});

/*
 * ## JUST_UPGRADED 之后不许再装一遍
 *
 * 2026-08-10 查出（Codex 读散文报出，复核确认）。原文两句紧挨着：
 *   "Output `JUST_UPGRADED <old> <new>` → report the completed upgrade; do not re-install.
 *    It does not exit early, so an `UPGRADE_AVAILABLE` line can follow it — handle both."
 * 而上一行写着 `UPGRADE_AVAILABLE <old> <new>` → **continue with Step 1**（Step 1 就是装）。
 *
 * 所以「handle both」照字面读 = 也走 UPGRADE_AVAILABLE 那条分支 = **再装一遍**，
 * 与同句的 "do not re-install" 直接打架。刚升完级的机器会被再升一次。
 *
 * 已改成：两条都报，但**两条都不走 Step 1**。
 */
describe("★ 刚升级完的那一支，不许再触发安装", () => {
    const md = (): string => readFileSync(join(ROOT, "skills", "parax-upgrade", "SKILL.md"), "utf8");

    test("JUST_UPGRADED 那条分支还在", () => {
        expect(md(), "JUST_UPGRADED 分支没了").toMatch(/Output `JUST_UPGRADED/);
    });

    test("★ 明写两条都报但都不走 Step 1 —— 「handle both」曾被读成再装一遍", () => {
        const t = md();
        expect(t, "没写清两条都报").toMatch(/Report both lines/i);
        expect(t, "没写清两条都不走 Step 1").toMatch(/run Step 1 for neither/i);
        expect(t, "还留着含糊的 handle both").not.toMatch(/— handle both\./);
    });

    test("★ 写明了为什么 —— 少了理由会被改回去", () => {
        expect(md(), "没说清再装一遍会重做刚做完的升级")
            .toMatch(/a second install would redo it/i);
    });
});
