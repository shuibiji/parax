/**
 * @fileoverview 配置 TypeScript 控制语句的大括号检查
 */
import tseslint from "typescript-eslint";

export default tseslint.config({
  files: ["bin/**/*.ts", "lib/**/*.ts", "scripts/**/*.ts"],
  languageOptions: {
    parser: tseslint.parser,
  },
  rules: {
    curly: ["error", "all"],
  },
});
