/**
 * @fileoverview 项目代号推导的黑盒测试。
 *
 * 代号决定台账写到哪个桶、读的时候去哪个桶找。算错了不会报错,只会静默地
 * 写进一个桶、读另一个桶——写方读方各自算出不同的代号,数据就永远对不上了。
 * 所以这里钉死两件事:无参数调用必须能算出真代号(从前算出空串,台账写进了
 * 一个空名字的桶里,再也找不回来);任何输入都不能带着 ../ 逃出项目目录。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";
import {slugify, sanitizeBranch, projectDir} from "../bin/parax-slug.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-slug.ts");

function cli(...args: string[]): string {
    const p = Bun.spawnSync(["bun", BIN, ...args], {cwd: ROOT, stdout: "pipe", stderr: "pipe"});
    expect(p.exitCode).toBe(0);
    return p.stdout.toString();
}

describe("项目代号", () => {
    test("无参数调用自行推导,绝不返回空串", () => {
        // 散文里 SLUG=$(parax-slug.ts) 是最常见的写法。从前这条路返回空串,
        // 台账就写进了一个叫空的桶里。
        const out = cli();
        expect(out.length).toBeGreaterThan(0);
        expect(out).not.toBe("unknown");
    });

    test("无参数推出来的代号,和把 git remote 传进去算出来的是同一个", () => {
        // 写方(评审散文,不传参)和读方(统计 bin,自行推导)必须落在同一个桶。
        const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
            cwd: ROOT,
            stdout: "pipe",
            stderr: "pipe",
        });
        const url = remote.stdout.toString().trim();
        expect(cli()).toBe(cli(url));
    });

    test("路径穿越被洗掉:../ 不能带着代号逃出项目目录", () => {
        expect(slugify("../../../etc")).toBe("etc");
        expect(slugify("../../../etc")).not.toContain("/");
        expect(slugify("../../../etc")).not.toContain("..");
    });

    test("projectDir 在源头堵穿越——所有台账/经验库的读写都走它", () => {
        // 各个 bin 的 slug 来自命令行参数,那是外部输入。指望每个调用方自己记得洗
        // 是靠不住的,所以拼路径的这一步必须自己洗。
        expect(projectDir("../../../etc")).toBe("~/.parax/projects/etc");
        expect(projectDir("../../../etc")).not.toContain("..");
    });

    test("projectDir 对正常代号幂等——不能把现有台账的路径洗坏", () => {
        // 这一条是上一条的安全带:如果 slugify 不幂等,给 projectDir 加消毒
        // 会让写方读方算出不同路径,历史台账全部失联。
        for (const slug of ["skills-parax", "owner-repo", "a.b_c-d", "unknown"]) {
            expect(slugify(slug)).toBe(slug);
            expect(projectDir(slug)).toBe(`~/.parax/projects/${slug}`);
        }
    });

    test("git 地址的各种写法都取到 owner/repo", () => {
        expect(slugify("git@github.com:owner/repo.git")).toBe("owner-repo");
        expect(slugify("https://github.com/owner/repo.git")).toBe("owner-repo");
        expect(slugify("ssh://git@host.com/owner/repo")).toBe("owner-repo");
        // scp 写法的 user@ 是可选的,git 认这种。少了这条,不同 owner 的同名仓库
        // 会算出同一个代号,共用一个台账桶。
        expect(slugify("github.com:owner/repo.git")).toBe("owner-repo");
    });

    test("Windows 盘符路径不能被当成 scp 地址吞掉", () => {
        // C: 长得像 host:,但主机名不可能只有一个字母。少了这道约束,
        // C:/Users/x/proj 会被算成 Users-x-proj。
        expect(slugify("C:/Users/x/proj")).toBe("proj");
    });

    test("普通目录路径取最后一段", () => {
        expect(slugify("/home/user/myproject")).toBe("myproject");
    });

    test("代号里只剩安全字符", () => {
        const dirty = slugify("a/b\\c;d`e$f'g\"h i");
        expect(dirty).toMatch(/^[a-zA-Z0-9._-]*$/);
    });
});

describe("分支名清洗", () => {
    test("斜杠和大写洗成小写连字符", () => {
        expect(sanitizeBranch("feature/Auth")).toBe("feature-auth");
    });

    test("空的或没有合法字符 → unknown", () => {
        expect(sanitizeBranch("")).toBe("unknown");
        expect(sanitizeBranch("///")).toBe("unknown");
    });

    test("branch 子命令走同一套清洗", () => {
        expect(cli("branch", "feature/Auth")).toBe("feature-auth");
    });
});
