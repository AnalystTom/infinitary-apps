import tseslint from "typescript-eslint";
import agent from "/home/russki/.agents/lint/no-comments.mjs";

export default tseslint.config(
  { ignores: ["dist/", "node_modules/", "test-results/", "playwright-report/"] },
  ...tseslint.configs.recommended,
  {
    plugins: { agent },
    rules: {
      "agent/no-comments": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              importNames: ["useEffect", "useLayoutEffect", "useInsertionEffect"],
              message: "Derive during render, act in event handlers, or use the query and live-update modules.",
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        { object: "React", property: "useEffect", message: "Effects are banned in product code." },
        { object: "React", property: "useLayoutEffect", message: "Effects are banned in product code." },
      ],
    },
  },
);
