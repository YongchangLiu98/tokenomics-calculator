import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("exports the AI Factory calculator as static HTML", async () => {
  const html = await readFile(new URL("../out/index.html", import.meta.url), "utf8");
  assert.match(html, /<title>Tokenomics Calculator<\/title>/i);
  assert.match(html, /AI FACTORY ECONOMICS/);
  assert.match(html, /按 Token 收入/);
  assert.match(html, /Video Gen/);
  assert.match(html, /按视频时长收入/);
  assert.match(html, /市场价格/);
  assert.match(html, /推理性能/);
  assert.match(html, /经营假设/);
  assert.match(html, /成本结构/);
  assert.match(html, /LIVE ECONOMIC OUTPUT/);
  assert.match(html, /预计月收入/);
  assert.match(html, /导出 PDF/);
  assert.match(html, /导出 PNG/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton/i);

  if (process.env.NEXT_PUBLIC_BASE_PATH === "/tokenomics-calculator") {
    assert.match(html, /(?:href|src)="\/tokenomics-calculator\/_next\//);
    assert.match(html, /href="\/tokenomics-calculator\/favicon\.svg"/);
    assert.doesNotMatch(html, /(?:href|src)="\/_next\//);
  }
});
