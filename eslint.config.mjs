import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default [
  { ignores: ["**/dist/**", "coverage/**", "data/twiggy_genie_v1/**"] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
];
