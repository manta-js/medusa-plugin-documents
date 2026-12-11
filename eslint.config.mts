import type { Linter } from "eslint";
import tsParser from "@typescript-eslint/parser";

const config: Linter.Config[] = [
  { ignores: ["node_modules/**", ".medusa/**"] },
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.ts", "examples/**/*.ts", "eslint.config.mts"],
    languageOptions: { parser: tsParser, parserOptions: { sourceType: "module", ecmaFeatures: { jsx: true } } },
    rules: {
      "no-debugger": "error",
      "no-unreachable": "error",
      "no-constant-condition": ["error", { checkLoops: false }],
      "no-cond-assign": ["error", "always"],
      "no-unsafe-finally": "error",
    },
  },
];
export default config;
