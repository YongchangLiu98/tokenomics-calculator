import assert from "node:assert/strict";
import test from "node:test";

function calculateVideoScenario(latency) {
  const gpuCount = 8;
  const hoursPerMonth = 730;
  const sellingPrice = 0.4;
  const capex = 720_000;
  const depreciationYears = 5;
  const cashOpExPerGpuHour = 1.29;
  const clipsPerHour = 3600 / latency;
  const monthlyClips = clipsPerHour * hoursPerMonth;
  const monthlyRevenue = monthlyClips * sellingPrice;
  const monthlyCashOpEx = cashOpExPerGpuHour * gpuCount * hoursPerMonth;
  const monthlyDepreciation = capex / (depreciationYears * 12);
  const monthlyAccountingCost = monthlyCashOpEx + monthlyDepreciation;
  const monthlyCashContribution = monthlyRevenue - monthlyCashOpEx;

  return {
    clipsPerHour,
    monthlyRevenue,
    costPerClip: monthlyAccountingCost / monthlyClips,
    grossMargin: (monthlyRevenue - monthlyAccountingCost) / monthlyRevenue * 100,
    paybackMonths: capex / monthlyCashContribution,
  };
}

test("MiniMax H3 SGLang defaults reproduce the acceptance scenario", () => {
  const result = calculateVideoScenario(19.04);
  assert.equal(result.clipsPerHour.toFixed(1), "189.1");
  assert.equal(Math.round(result.monthlyRevenue), 55_210);
  assert.equal(result.costPerClip.toFixed(3), "0.142");
  assert.equal(result.grossMargin.toFixed(1), "64.6");
  assert.equal(result.paybackMonths.toFixed(1), "15.1");
});

test("MiniMax H3 Sol-Engine defaults reproduce the acceptance scenario", () => {
  const result = calculateVideoScenario(6.883);
  assert.equal(result.clipsPerHour.toFixed(1), "523.0");
  assert.equal(Math.round(result.monthlyRevenue), 152_724);
  assert.equal(result.costPerClip.toFixed(3), "0.051");
  assert.equal(result.grossMargin.toFixed(1), "87.2");
  assert.equal(result.paybackMonths.toFixed(1), "5.0");
});
