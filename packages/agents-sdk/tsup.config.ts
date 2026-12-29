import { defineConfig } from "tsup";

// One entry, ESM and CJS, with declarations. The on-chain error classes are
// a local copy of the ones in @three-ws/solana-agent, so
// the published package has zero runtime dependencies.
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: true,
  target: "node20",
  platform: "neutral",
});
