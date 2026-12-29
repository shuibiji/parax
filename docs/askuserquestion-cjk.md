# AskUserQuestion — non-ASCII / CJK characters

Read this on demand when a question contains Chinese (繁體/簡體),
Japanese, Korean, or other non-ASCII text. The operative rule is in the
UTF-8 guidance in `AskUserQuestion Format`; this guide explains it with an example.

## The rule

When any string field (question, option label, option description) contains
non-ASCII text, emit the literal UTF-8 characters in the JSON string. **Never
escape them as `\uXXXX`.**

Use literal UTF-8 in questions on Claude Code, Codex and Antigravity. In tool
arguments, escape only the characters required by JSON syntax.

## Why escaping fails

A hand-written escape can select the wrong character. For example, `\u3103`
encodes `㄃` (U+3103), not `管` (U+7BA1). Using it for the first character
of `管理工具` gives the user `㄃理工具`.

Keep the characters literal even in long, multi-line questions.

- Wrong: `"question": "請選擇\u3103理工具"`
- Right: `"question": "請選擇管理工具"`
