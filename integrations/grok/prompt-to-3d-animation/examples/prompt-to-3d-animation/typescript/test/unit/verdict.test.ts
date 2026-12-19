import assert from "node:assert/strict";
import { test } from "node:test";
import { betterVerdict, passes } from "../../src/animation.ts";
import { checkVerdict } from "../../src/schemas.ts";
import { verdict as mockVerdict } from "../mock-grok.ts";

// The mock's verdicts, read through the same schema check as the API's.
const verdict = (...args: Parameters<typeof mockVerdict>) => checkVerdict(mockVerdict(...args));

test("betterVerdict prefers a passing verdict, then the higher score", () => {
  const swapped = verdict(90, [{ kind: "swapped_limbs", part: "left_arm", moments: [1], detail: "Arms swapped." }]);
  const good = verdict(74);
  const low = verdict(52);
  assert.equal(passes(swapped), false);
  assert.equal(betterVerdict(swapped, good), good, "a pass beats a higher score that fails");
  assert.equal(betterVerdict(good, swapped), good);
  assert.equal(betterVerdict(low, verdict(58)).score, 58);
  assert.equal(betterVerdict(verdict(82), verdict(70)).score, 82);
});
