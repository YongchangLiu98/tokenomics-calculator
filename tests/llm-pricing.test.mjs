import assert from "node:assert/strict";
import test from "node:test";

function effectiveInputPrice({ cacheMissPrice, cacheHitPrice, cacheHitRate }) {
  return cacheMissPrice * (1 - cacheHitRate / 100) + cacheHitPrice * (cacheHitRate / 100);
}

test("manual Cache Hit Rate changes the effective LLM input price", () => {
  assert.equal(effectiveInputPrice({ cacheMissPrice: 1, cacheHitPrice: 0.2, cacheHitRate: 0 }), 1);
  assert.equal(effectiveInputPrice({ cacheMissPrice: 1, cacheHitPrice: 0.2, cacheHitRate: 50 }), 0.6);
  assert.equal(effectiveInputPrice({ cacheMissPrice: 1, cacheHitPrice: 0.2, cacheHitRate: 100 }), 0.2);
});
