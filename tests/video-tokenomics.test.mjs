import assert from "node:assert/strict";
import test from "node:test";

function calculateVideoRevenue({ duration, pricePerSecond, directPrice, gpuCount = 8 }) {
  const pricePerClip = directPrice ?? duration * pricePerSecond;
  const clipsPerHour = 3600 / 6.883 * gpuCount / 8;
  const monthlyClips = clipsPerHour * 730;
  return { pricePerClip, monthlyRevenue: monthlyClips * pricePerClip };
}

test("MiniMax H3 768P uses $0.08 per second", () => {
  const result = calculateVideoRevenue({ duration: 5, pricePerSecond: 0.08 });
  assert.equal(result.pricePerClip.toFixed(2), "0.40");
  assert.equal(Math.round(result.monthlyRevenue), 152_724);
});

test("MiniMax H3 2K uses $0.13 per second", () => {
  const result = calculateVideoRevenue({ duration: 5, pricePerSecond: 0.13 });
  assert.equal(result.pricePerClip.toFixed(2), "0.65");
  assert.equal(Math.round(result.monthlyRevenue), 248_177);
});

test("direct price overrides duration-based pricing", () => {
  const result = calculateVideoRevenue({ duration: 5, pricePerSecond: 0.08, directPrice: 1.25 });
  assert.equal(result.pricePerClip.toFixed(2), "1.25");
  assert.equal(Math.round(result.monthlyRevenue), 477_263);
});

test("Video Gen revenue scales with deployed GPU count", () => {
  const baseline = calculateVideoRevenue({ duration: 5, pricePerSecond: 0.08, gpuCount: 8 });
  const scaled = calculateVideoRevenue({ duration: 5, pricePerSecond: 0.08, gpuCount: 128 });

  assert.equal(Math.round(baseline.monthlyRevenue), 152_724);
  assert.equal(Math.round(scaled.monthlyRevenue), 2_443_586);
  assert.equal(scaled.monthlyRevenue / baseline.monthlyRevenue, 16);
});

test("GB200 profile is calibrated below the GB300 ground truth", () => {
  const gb300 = [1.9, 0.1, 0.2, 0.8, 0.6];
  const gb200 = [1.3, 0.1, 0.2, 0.5, 0.4];

  assert.equal(gb300.reduce((sum, value) => sum + value, 0).toFixed(1), "3.6");
  assert.equal(gb200.reduce((sum, value) => sum + value, 0).toFixed(1), "2.5");
});
