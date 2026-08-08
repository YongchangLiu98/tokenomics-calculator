import assert from "node:assert/strict";
import test from "node:test";

function effectiveInputPrice({ cacheMissPrice, cacheHitPrice, cacheHitRate }) {
  return cacheMissPrice * (1 - cacheHitRate / 100) + cacheHitPrice * (cacheHitRate / 100);
}

function deriveManualInputPrices({ effectivePrice, cacheHitRate, discountRatio }) {
  const hitShare = cacheHitRate / 100;
  const cacheMissPrice = effectivePrice / ((1 - hitShare) + discountRatio * hitShare);
  return { cacheMissPrice, cacheHitPrice: cacheMissPrice * discountRatio };
}

test("manual Cache Hit Rate changes the effective LLM input price", () => {
  assert.equal(effectiveInputPrice({ cacheMissPrice: 1, cacheHitPrice: 0.2, cacheHitRate: 0 }), 1);
  assert.equal(effectiveInputPrice({ cacheMissPrice: 1, cacheHitPrice: 0.2, cacheHitRate: 50 }), 0.6);
  assert.equal(effectiveInputPrice({ cacheMissPrice: 1, cacheHitPrice: 0.2, cacheHitRate: 100 }), 0.2);
});

test("switching from Weighted Average to manual pricing preserves the effective input price", () => {
  const effectivePrice = 0.361;
  const cacheHitRate = 81.6;
  const prices = deriveManualInputPrices({ effectivePrice, cacheHitRate, discountRatio: 0.1 });

  const reconstructedPrice = effectiveInputPrice({
    cacheMissPrice: prices.cacheMissPrice,
    cacheHitPrice: prices.cacheHitPrice,
    cacheHitRate,
  });

  assert.ok(Math.abs(reconstructedPrice - effectivePrice) < 1e-12);
});

test("calculates infrastructure cost per million output tokens", () => {
  const monthlyCost = 29_200;
  const monthlyOutputTokens = 6_400 * 3600 * 730;
  const costPerMillionOutputTokens = monthlyCost / (monthlyOutputTokens / 1_000_000);

  assert.equal(costPerMillionOutputTokens.toFixed(2), "1.74");
});

test("calculates the minimum Output price after Input revenue", () => {
  const outputTokenMillions = 10;
  const monthlyCost = 100;
  const monthlyInputRevenue = 40;
  const breakEvenOutputPrice = Math.max(0, (monthlyCost - monthlyInputRevenue) / outputTokenMillions);
  const inputRevenueAlreadyCoversCost = Math.max(0, (monthlyCost - 120) / outputTokenMillions);

  assert.equal(breakEvenOutputPrice, 6);
  assert.equal(inputRevenueAlreadyCoversCost, 0);
});
