/**
 * @fileoverview 配置生产代码的控制流、比较和变量使用规则
 */
import tseslint from "typescript-eslint";

export default tseslint.config({
  files: ["bin/**/*.ts", "lib/**/*.ts", "scripts/**/*.ts", "hosts/**/*.ts", "hooks/**/*.ts", "setup.ts"],
  plugins: {
    "@typescript-eslint": tseslint.plugin,
  },
  languageOptions: {
    parser: tseslint.parser,
  },
  rules: {
    curly: ["error", "all"],
    "no-nested-ternary": "error",
    "no-useless-catch": "error",
    eqeqeq: ["error", "always"],
    "prefer-const": "error",
    "no-var": "error",
    "no-shadow": "off",
    "@typescript-eslint/no-shadow": "error",
    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/consistent-type-imports": "error",
    "@typescript-eslint/no-unused-vars": ["error", {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
    }],
  },
});
