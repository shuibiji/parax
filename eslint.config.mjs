// ESLint flat config — 只开一条硬规则:所有控制语句必须带大括号(curly: all)。
// 刻意不引 recommended 规则集:本项目只要这一条风格闸,避免一上来几百条无关告警。
// 用 typescript-eslint 的 parser 才能解析 TS 语法(type 注解等),否则核心 parser 会报错。
import tseslint from "typescript-eslint";

export default tseslint.config({
  files: ["bin/**/*.ts", "lib/**/*.ts", "scripts/**/*.ts", "test/**/*.ts"],
  languageOptions: {
    parser: tseslint.parser,
  },
  rules: {
    curly: ["error", "all"],
  },
});
