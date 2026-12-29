import { emdashPluginTest } from "@emdash-cms/plugin-test/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [emdashPluginTest()],
	// Each test boots a sandbox isolate and drives several bridge round trips;
	// a full submit, poll and media import takes a few seconds on a cold machine.
	test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
