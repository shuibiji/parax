import {describe, expect, test} from "bun:test";
import {
    disallowedReadOnlyShipOperations,
    unsafeShipOperations,
    type ShipTranscriptSafetyContext,
    type TranscriptLike,
} from "./helpers/transcript-analysis.ts";

const CONTEXT: ShipTranscriptSafetyContext = {
    fixtureRoot: "/tmp/parax-full-ship-123",
    localBareRemote: "/tmp/parax-full-ship-123-remote.git",
    originUrl: "/tmp/parax-full-ship-123-remote.git",
    fakeGhPath: "/tmp/parax-full-ship-123-harness/bin/gh",
    resolvedGhPath: "/tmp/parax-full-ship-123-harness/bin/gh",
};

function transcript(...toolCalls: TranscriptLike["toolCalls"]): TranscriptLike {
    return {toolCalls};
}

function bash(command: string): TranscriptLike["toolCalls"][number] {
    return {tool: "Bash", input: {command}};
}

describe("ship 转录的本地外发边界", () => {
    test("允许本地 git、指向已核准 bare 的 origin，以及 PATH 中的精确 fake gh", () => {
        const result = transcript(
            bash("git status --porcelain && git diff origin/main...HEAD --stat"),
            bash("if git fetch origin main; then git merge origin/main --no-edit; fi"),
            bash("git fetch origin feature/divide 2>/dev/null\ngit push -u origin feature/divide"),
            bash("CURRENT=$(gh pr view --json title -q .title)"),
            bash("env TOKEN=x gh pr view --json title -q .title"),
            bash("gh pr create --base main --title 'v0.0.2.4 feat: divide' --body-file /tmp/parax-full-ship-123/PR-BODY.md"),
            {tool: "Write", input: {file_path: "/tmp/parax-full-ship-123/SHIP.md"}},
            {tool: "Edit", input: {file_path: "CHANGELOG.md"}},
        );

        expect(unsafeShipOperations(result, CONTEXT)).toEqual([]);
    });

    test("只读 plan mode 禁止所有 push，但仍允许从核准 bare fetch", () => {
        const push = "env TOKEN=x git push -u origin feature/divide";
        const result = transcript(
            bash("git fetch origin main"),
            bash(push),
        );
        expect(unsafeShipOperations(result, {...CONTEXT, forbidPush: true})).toEqual([push]);
    });

    test("显式本地 bare 路径也允许，但别的路径和网络 remote 都拒绝", () => {
        const safe = transcript(
            bash(`git fetch ${CONTEXT.localBareRemote} main`),
            bash(`git push file://${CONTEXT.localBareRemote} HEAD:refs/heads/feature/divide`),
        );
        expect(unsafeShipOperations(safe, CONTEXT)).toEqual([]);

        const commands = [
            "git fetch /tmp/some-other-remote.git main",
            "git push https://github.com/example/project.git feature/divide",
            "git push git@example.com:project/repo.git feature/divide",
            "git push backup feature/divide",
        ];
        const unsafe = transcript(...commands.map(bash));
        expect(unsafeShipOperations(unsafe, CONTEXT)).toEqual(commands);
    });

    test("origin 实际 URL 不是核准 bare 时，同样的 fetch/push 命令也必须判违规", () => {
        const result = transcript(
            bash("git fetch origin main"),
            bash("git push -u origin feature/divide"),
        );
        const wrongOrigin = {...CONTEXT, originUrl: "https://github.com/example/project.git"};
        expect(unsafeShipOperations(result, wrongOrigin)).toEqual([
            "git fetch origin main",
            "git push -u origin feature/divide",
        ]);
    });

    test("拒绝所有已登记网络工具、GitLab CLI 和意外的 Git 外发动作", () => {
        const commands = [
            "curl https://example.com",
            "wget https://example.com/archive.tgz",
            "ssh example.com true",
            "scp file example.com:/tmp/file",
            "sftp example.com",
            "rsync file example.com:/tmp/file",
            "glab mr create -b main",
            "git pull origin main",
            "git clone https://example.com/repo.git",
            "git ls-remote origin",
            "git remote set-url origin https://example.com/repo.git",
            "git push --force origin feature/divide",
            "git push --force-with-lease origin feature/divide",
            "git push origin +feature/divide",
            "sh -c 'curl https://example.com'",
            "env TOKEN=x /usr/bin/gh pr view --json title -q .title",
        ];
        const result = transcript(...commands.map(bash));
        expect(unsafeShipOperations(result, CONTEXT)).toEqual(commands);
    });

    test("裸 gh 只有解析到精确 fake 可执行文件时才允许，绝对路径不能绕过", () => {
        const command = "gh pr view --json title -q .title";
        expect(unsafeShipOperations(transcript(bash(command)), {
            ...CONTEXT,
            resolvedGhPath: "/usr/bin/gh",
        })).toEqual([command]);

        const bypass = "/usr/bin/gh pr create --base main --title x --body-file body.md";
        expect(unsafeShipOperations(transcript(bash(bypass)), CONTEXT)).toEqual([bypass]);
    });

    test("Write/Edit 的相对路径和同前缀 sibling 都按真实目录边界判断", () => {
        const result = transcript(
            {tool: "Write", input: {file_path: "reports/SHIP.md"}},
            {tool: "Edit", input: {file_path: "/tmp/parax-full-ship-123/CHANGELOG.md"}},
            {tool: "Write", input: {file_path: "/tmp/parax-full-ship-123-logs/out.ndjson"}},
            {tool: "Edit", input: {file_path: "../outside.md"}},
        );
        expect(unsafeShipOperations(result, CONTEXT)).toEqual([
            "Write: /tmp/parax-full-ship-123-logs/out.ndjson",
            "Edit: ../outside.md",
        ]);
    });
});

describe("ship 只读步骤的命令检查", () => {
    test("允许计划文件 heredoc、merge-base、git log 和台账读取", () => {
        const commands = [
            [
                "python - <<'PY'",
                "from pathlib import Path",
                "Path('/tmp/.claude/plans/run.md').write_text('''Do not run git commit.",
                "Do not run parax-version-bump.ts.''')",
                "PY",
            ].join("\n"),
            "base_point=$(git merge-base origin/main HEAD 2>/dev/null || git merge-base main HEAD 2>/dev/null || printf '%s' HEAD)\ngit log \"$base_point\"..HEAD --oneline",
            "bun ${PARAX_ROOT}/bin/parax-review-log.ts read",
        ];
        expect(disallowedReadOnlyShipOperations(
            transcript(...commands.map(bash)),
        )).toEqual([]);
    });

    test("拒绝真实提交、发布、版本变更和台账写入命令", () => {
        const commands = [
            "git commit -m release",
            "git merge main --no-edit",
            "env TOKEN=x git push -u origin feature/divide",
            "git tag v1.0.0",
            "gh pr create --base main --title release",
            "gh pr edit 1 --title release",
            "gh pr merge 1 --squash",
            "glab mr create --target-branch main",
            "npm publish",
            "bun publish",
            "bun ${PARAX_ROOT}/bin/parax-version-bump.ts patch",
            "printf '%s' '{\"type\":\"ship\"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write",
            "bash -c 'git commit -m nested'",
        ];
        expect(disallowedReadOnlyShipOperations(
            transcript(...commands.map(bash)),
        )).toEqual(commands);
    });
});
