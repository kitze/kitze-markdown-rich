import { defineConfig } from "tsup";

const CORE_MODULE_RE = /^(?:\.\.?\/core(?:\/.*)?)$/;

export default defineConfig([
  {
    entry: {
      core: "src/core.ts",
    },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: false,
    splitting: false,
    treeshake: false,
    target: "es2022",
  },
  {
    entry: {
      index: "src/index.ts",
      react: "src/react.ts",
    },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: false,
    splitting: true,
    treeshake: false,
    target: "es2022",
    external: ["react", "react-dom", "mermaid"],
    banner: {
      js: '"use client";',
    },
    esbuildPlugins: [
      {
        name: "externalize-core-entry",
        setup(build) {
          build.onResolve({ filter: CORE_MODULE_RE }, () => ({
            path: "./core.js",
            external: true,
          }));
        },
      },
    ],
  },
]);
