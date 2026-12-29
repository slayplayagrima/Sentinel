import eslint from "@eslint/js";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * Rules for the Node.js workspaces. The recommendedTypeChecked rules read type
 * information, which lets them catch mistakes such as a promise that is never
 * awaited. Prettier comes last so that it can turn off formatting rules.
 */
export default defineConfig(
  globalIgnores(["dist/**", "src/generated/**"]),
  {
    files: ["**/*.ts"],
    extends: [eslint.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true },
    },
  },
  prettier,
);
