"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type OpenRouterModel = {
  id: string;
  name: string;
  inputPrice: number;
  outputPrice: number;
  cacheReadPrice: number | null;
  contextLength: number;
};

type WeightedPricing = {
  inputPrice: number;
  outputPrice: number;
  cacheHitRate: number | null;
  providerCount: number;
  windowDays: number;
  updatedAt: string;
};

type RawOpenRouterModel = {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
  };
};

type EffectivePricing = {
  weightedInputPrice?: number;
  weightedOutputPrice?: number;
  weightedCacheHitRate?: number;
  providerSummaries?: unknown[];
};

type CostKey = "infrastructure" | "dataCenter" | "power" | "operations" | "financing";

const OPENROUTER_API = "https://openrouter.ai/api";
const ACCESS_HASH = process.env.NEXT_PUBLIC_ACCESS_HASH ?? "";
const ACCESS_SESSION_KEY = "tokenomics-calculator-access";

const COST_ITEMS: Array<{ key: CostKey; label: string; hint: string }> = [
  { key: "infrastructure", label: "基础设施成本", hint: "服务器、机架、折旧与基础设施间接费用" },
  { key: "dataCenter", label: "数据中心成本", hint: "机房、托管与数据中心服务费用" },
  { key: "power", label: "电力成本", hint: "电力消耗、制冷及电力合约成本" },
  { key: "operations", label: "运营成本", hint: "日常运营、维护和技术支持成本" },
  { key: "financing", label: "融资成本", hint: "资本占用、利息与债务成本" },
];

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const moneyPrecise = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

function hasWeightedData(data: EffectivePricing | null): data is EffectivePricing & {
  weightedInputPrice: number;
  weightedOutputPrice: number;
  providerSummaries: unknown[];
} {
  return Boolean(
    data &&
    Number.isFinite(data.weightedInputPrice) &&
    Number.isFinite(data.weightedOutputPrice) &&
    data.providerSummaries?.length,
  );
}

async function fetchEffectivePricing(modelId: string): Promise<EffectivePricing | null> {
  const url = new URL(`${OPENROUTER_API}/frontend/v1/stats/effective-pricing`);
  url.searchParams.set("permaslug", modelId);
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) return null;
  const payload = await response.json() as { data?: EffectivePricing };
  return payload.data ?? null;
}

async function fetchWeightedPricing(modelId: string): Promise<WeightedPricing> {
  let data = await fetchEffectivePricing(modelId);

  if (!hasWeightedData(data)) {
    const modelPath = modelId.split("/").map(encodeURIComponent).join("/");
    const endpointsResponse = await fetch(
      `${OPENROUTER_API}/v1/models/${modelPath}/endpoints`,
      { cache: "no-store" },
    );

    if (endpointsResponse.ok) {
      const payload = await endpointsResponse.json() as {
        data?: { endpoints?: Array<{ name?: string }> };
      };
      const candidates = Array.from(new Set(
        (payload.data?.endpoints ?? [])
          .map((endpoint) => endpoint.name?.split(" | ").at(-1)?.trim() ?? "")
          .filter((candidate) => candidate.includes("/") && candidate !== modelId),
      ));

      for (const candidate of candidates.slice(0, 8)) {
        const candidateData = await fetchEffectivePricing(candidate);
        if (hasWeightedData(candidateData)) {
          data = candidateData;
          break;
        }
      }
    }
  }

  if (!hasWeightedData(data)) {
    throw new Error("OpenRouter 当前未返回该模型的 Weighted Average 统计");
  }

  return {
    inputPrice: data.weightedInputPrice,
    outputPrice: data.weightedOutputPrice,
    cacheHitRate: Number.isFinite(data.weightedCacheHitRate)
      ? data.weightedCacheHitRate! * 100
      : null,
    providerCount: data.providerSummaries.length,
    windowDays: 30,
    updatedAt: new Date().toISOString(),
  };
}

function MetricCard({ label, value, hint, accent, wide }: { label: string; value: string; hint: string; accent?: boolean; wide?: boolean }) {
  return (
    <div className={`metric-card ${accent ? "accent" : ""} ${wide ? "wide" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{hint}</small>
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, unit, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (value: number) => void;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <label className="slider-row">
      <span className="slider-heading"><span>{label}</span><strong>{number.format(value)}{unit}</strong></span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--fill": `${fill}%` } as React.CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function EditableNumberInput({
  value,
  min,
  max,
  step,
  onChange,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayedValue = draft ?? (value === 0 ? "" : String(value));

  const updateDraft = (nextDraft: string) => {
    setDraft(nextDraft);
    if (nextDraft === "") {
      onChange(0);
      return;
    }

    const nextValue = Number(nextDraft);
    if (Number.isFinite(nextValue)) {
      onChange(nextValue);
    }
  };

  const finishEditing = () => {
    if (displayedValue === "") {
      onChange(0);
      setDraft(null);
      return;
    }

    const parsed = Number(displayedValue);
    if (!Number.isFinite(parsed)) {
      onChange(0);
      setDraft(null);
      return;
    }

    const clamped = Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, parsed));
    onChange(clamped);
    setDraft(null);
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={displayedValue}
      placeholder="0"
      onFocus={() => setDraft(displayedValue)}
      onBlur={finishEditing}
      onChange={(event) => updateDraft(event.target.value)}
    />
  );
}

async function hashPassword(password: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function AccessGate({ onUnlock }: { onUnlock: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  const submitPassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setChecking(true);
    setError("");

    const candidateHash = await hashPassword(password);
    if (candidateHash === ACCESS_HASH) {
      window.sessionStorage.setItem(ACCESS_SESSION_KEY, "granted");
      onUnlock();
      return;
    }

    setChecking(false);
    setError("密码不正确，请重试。");
  };

  return (
    <main className="access-shell">
      <section className="access-card" aria-labelledby="access-title">
        <div className="brand access-brand"><span className="brand-mark">T8$</span><div><strong>Tokenomics</strong><small>AI FACTORY ECONOMICS</small></div></div>
        <span className="access-eyebrow">PRIVATE ACCESS</span>
        <h1 id="access-title">AI Factory Calculator</h1>
        <p>输入访问密码以继续。验证结果仅在当前浏览器会话中保留。</p>
        <form onSubmit={submitPassword}>
          <label htmlFor="access-password">访问密码</label>
          <input
            id="access-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
          />
          {error ? <span className="access-error" role="alert">{error}</span> : null}
          <button type="submit" disabled={!password || checking}>
            {checking ? "验证中…" : "进入 Calculator"}
          </button>
        </form>
        <small className="access-note">CLIENT-SIDE ACCESS GATE · NO API KEYS STORED</small>
      </section>
    </main>
  );
}

export default function Home() {
  const [accessGranted, setAccessGranted] = useState(!ACCESS_HASH);

  useEffect(() => {
    if (ACCESS_HASH && window.sessionStorage.getItem(ACCESS_SESSION_KEY) === "granted") {
      const timeout = window.setTimeout(() => setAccessGranted(true), 0);
      return () => window.clearTimeout(timeout);
    }
  }, []);

  if (!accessGranted) {
    return <AccessGate onUnlock={() => setAccessGranted(true)} />;
  }

  return <Calculator />;
}

function Calculator() {
  const [businessMode, setBusinessMode] = useState<"llm" | "video">("llm");
  const [priceMode, setPriceMode] = useState<"market" | "manual">("market");
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [modelQuery, setModelQuery] = useState("GLM 5.2");
  const [selectedModelId, setSelectedModelId] = useState("");
  const [priceLoading, setPriceLoading] = useState(true);
  const [weightedLoading, setWeightedLoading] = useState(false);
  const [weightedPricing, setWeightedPricing] = useState<WeightedPricing | null>(null);
  const [priceUpdated, setPriceUpdated] = useState("");
  const [priceError, setPriceError] = useState("");

  const [inputRatio, setInputRatio] = useState(90);
  const [manualCacheMissPrice, setManualCacheMissPrice] = useState(0);
  const [manualCacheHitPrice, setManualCacheHitPrice] = useState(0);
  const [manualOutputPrice, setManualOutputPrice] = useState(0);
  const [manualCacheHitRate, setManualCacheHitRate] = useState(80);
  const [demandUtilization, setDemandUtilization] = useState(80);
  const [gpuCount, setGpuCount] = useState(8);
  const [hoursPerMonth, setHoursPerMonth] = useState(730);
  const [retirementYears, setRetirementYears] = useState(5);
  const [costMode, setCostMode] = useState<"breakdown" | "override">("breakdown");
  const [overrideCostPerGpuHour, setOverrideCostPerGpuHour] = useState(4.31);
  const [costs, setCosts] = useState<Record<CostKey, number>>({
    infrastructure: 2.28,
    dataCenter: 0.15,
    power: 0.21,
    operations: 0.95,
    financing: 0.72,
  });
  const [manualThroughput, setManualThroughput] = useState(0);

  const refreshPrices = useCallback(async () => {
    setPriceLoading(true);
    setPriceError("");
    try {
      const response = await fetch(`${OPENROUTER_API}/v1/models`, { cache: "no-store" });
      if (!response.ok) throw new Error("价格服务暂时不可用");
      const payload = await response.json() as { data?: RawOpenRouterModel[] };
      const nextModels = (payload.data ?? [])
        .filter((model) => Number(model.pricing?.prompt) >= 0 && Number(model.pricing?.completion) >= 0)
        .map((model) => ({
          id: model.id,
          name: model.name || model.id,
          inputPrice: Number(model.pricing?.prompt || 0) * 1_000_000,
          outputPrice: Number(model.pricing?.completion || 0) * 1_000_000,
          cacheReadPrice: model.pricing?.input_cache_read
            ? Number(model.pricing.input_cache_read) * 1_000_000
            : null,
          contextLength: model.context_length || 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const updatedAt = new Date().toISOString();
      setModels(nextModels);
      setPriceUpdated(updatedAt);
      setSelectedModelId((current) => current || nextModels.find((item) => item.id === "z-ai/glm-5.2")?.id || nextModels.find((item) => `${item.id} ${item.name}`.toLowerCase().includes("glm 5.2"))?.id || nextModels[0]?.id || "");
    } catch (error) {
      setPriceError(error instanceof Error ? error.message : "无法读取价格");
    } finally {
      setPriceLoading(false);
    }
  }, []);

  const refreshWeightedPricing = useCallback(async (modelId: string) => {
    if (!modelId) return;
    setWeightedLoading(true);
    setPriceError("");
    setWeightedPricing(null);
    try {
      const payload = await fetchWeightedPricing(modelId);
      setWeightedPricing(payload);
      setPriceUpdated(payload.updatedAt);
    } catch (error) {
      setPriceError(error instanceof Error ? error.message : "无法读取 Weighted Average");
    } finally {
      setWeightedLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => void refreshPrices(), 0);
    return () => window.clearTimeout(timeout);
  }, [refreshPrices]);

  useEffect(() => {
    if (!selectedModelId) return;
    const timeout = window.setTimeout(() => void refreshWeightedPricing(selectedModelId), 0);
    return () => window.clearTimeout(timeout);
  }, [selectedModelId, refreshWeightedPricing]);

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    return models.filter((model) => !q || model.id.toLowerCase().includes(q) || model.name.toLowerCase().includes(q)).slice(0, 80);
  }, [models, modelQuery]);

  const selectedModel = models.find((model) => model.id === selectedModelId) || filteredModels[0];

  const outputRatio = 100 - inputRatio;
  const hasWeightedPricing = priceMode === "manual" || weightedPricing !== null;
  const marketInputPrice = weightedPricing?.inputPrice || 0;
  const inputPrice = priceMode === "manual"
    ? manualCacheMissPrice * (1 - manualCacheHitRate / 100) + manualCacheHitPrice * (manualCacheHitRate / 100)
    : marketInputPrice;
  const outputPrice = priceMode === "manual" ? manualOutputPrice : weightedPricing?.outputPrice || 0;
  const weightedPrice = inputPrice * (inputRatio / 100) + outputPrice * (outputRatio / 100);
  const totalThroughput = manualThroughput * gpuCount;
  const soldThroughput = totalThroughput * (demandUtilization / 100);
  const outputTokensMonth = soldThroughput * 3600 * hoursPerMonth;
  const inputTokensMonth = outputRatio > 0 ? outputTokensMonth * inputRatio / outputRatio : 0;
  const monthlyRevenue = (inputTokensMonth * inputPrice + outputTokensMonth * outputPrice) / 1_000_000;
  const revenuePerGpuHour = gpuCount > 0 && hoursPerMonth > 0 ? monthlyRevenue / gpuCount / hoursPerMonth : 0;
  const annualRevenue = monthlyRevenue * 12;
  const breakdownCostPerGpuHour = Object.values(costs).reduce((sum, value) => sum + value, 0);
  const costPerGpuHour = costMode === "override" ? overrideCostPerGpuHour : breakdownCostPerGpuHour;
  const monthlyOperatingCost = costPerGpuHour * gpuCount * hoursPerMonth;
  const monthlyGrossProfit = monthlyRevenue - monthlyOperatingCost;
  const annualGrossProfit = monthlyGrossProfit * 12;
  const grossMargin = monthlyRevenue > 0 ? monthlyGrossProfit / monthlyRevenue * 100 : 0;
  const profitPerGpuHour = gpuCount > 0 && hoursPerMonth > 0 ? monthlyGrossProfit / gpuCount / hoursPerMonth : 0;
  const fullUtilRevenuePerGpuHour = outputRatio > 0
    ? manualThroughput * 3600 * (inputPrice * inputRatio / outputRatio + outputPrice) / 1_000_000
    : 0;
  const costCoverageMinutes = fullUtilRevenuePerGpuHour > 0 ? costPerGpuHour / fullUtilRevenuePerGpuHour * 60 : null;
  const breakEvenUtilization = fullUtilRevenuePerGpuHour > 0 ? costPerGpuHour / fullUtilRevenuePerGpuHour * 100 : null;
  const revenueCostMultiple = costPerGpuHour > 0 ? revenuePerGpuHour / costPerGpuHour : null;
  const retirementMonths = retirementYears * 12;
  const impliedHardwareInvestment = costMode === "breakdown"
    ? costs.infrastructure * gpuCount * hoursPerMonth * retirementMonths
    : null;
  const monthlyCashOperatingCost = costMode === "breakdown"
    ? (breakdownCostPerGpuHour - costs.infrastructure) * gpuCount * hoursPerMonth
    : null;
  const monthlyPaybackCashFlow = monthlyCashOperatingCost === null ? null : monthlyRevenue - monthlyCashOperatingCost;
  const paybackMonths = impliedHardwareInvestment !== null && monthlyPaybackCashFlow !== null && monthlyPaybackCashFlow > 0
    ? impliedHardwareInvestment / monthlyPaybackCashFlow
    : null;

  const updateCost = (key: CostKey, value: number) => {
    setCosts((current) => ({ ...current, [key]: Math.max(0, value) }));
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">T8$</span><div><strong>Tokenomics</strong><small>AI FACTORY ECONOMICS</small></div></div>
        <div className="topbar-actions">
          <span className="live-pill"><i /> {businessMode === "llm" ? "LIVE DATA" : "VIDEO SCENARIO"}</span>
          <a href={businessMode === "llm" ? "https://openrouter.ai/models" : "https://nvlabs.github.io/Sana/Sol-Engine/H3/"} target="_blank" rel="noreferrer">{businessMode === "llm" ? "OpenRouter" : "Sol-H3"} ↗</a>
        </div>
      </header>

      <section className="hero">
        <div><span className="eyebrow">TOKENOMICS CALCULATOR // {businessMode === "llm" ? "LLM" : "VIDEO"}</span><h1>{businessMode === "llm" ? "Measure every token." : "Price every clip."}<br /><em>Engineer the return.</em></h1></div>
        <p>{businessMode === "llm" ? "连接实时市场价格、推理吞吐与基础设施成本，把每张 GPU 的算力转化为可计算的收入、利润和盈亏平衡点。" : "把视频售价、端到端生成延迟、验收率与基础设施投入放进同一套模型，计算每条视频的成本、现金贡献与回本周期。"}</p>
      </section>

      <section className="product-mode-bar" aria-label="业务模式选择">
        <div><span>REVENUE MODEL</span><strong>选择收入计量方式</strong></div>
        <div className="product-mode-switch" role="group" aria-label="收入模式">
          <button className={businessMode === "llm" ? "active" : ""} onClick={() => setBusinessMode("llm")}><b>LLM</b><span>按 Token 收入</span></button>
          <button className={businessMode === "video" ? "active" : ""} onClick={() => setBusinessMode("video")}><b>视频生成</b><span>按验收视频收入</span></button>
        </div>
      </section>

      {businessMode === "video" ? <VideoCalculator /> : (
      <section className="workspace">
        <div className="control-column">
          <article className="panel">
            <div className="panel-title"><span className="step">01</span><div><h2>市场价格</h2><p>OpenRouter 过去 30 天 Weighted Average</p></div><button className="icon-button" onClick={() => { refreshPrices(); if (selectedModelId) refreshWeightedPricing(selectedModelId); }} disabled={priceLoading || weightedLoading} aria-label="刷新 OpenRouter Weighted Average">{priceLoading || weightedLoading ? "···" : "↻"}</button></div>
            <div className="mode-switch" role="group" aria-label="价格模式">
              <button className={priceMode === "market" ? "active" : ""} onClick={() => setPriceMode("market")}>OpenRouter Weighted Average</button>
              <button className={priceMode === "manual" ? "active" : ""} onClick={() => {
                if (manualCacheMissPrice === 0 && manualCacheHitPrice === 0 && manualOutputPrice === 0) {
                  setManualCacheMissPrice(selectedModel?.inputPrice || weightedPricing?.inputPrice || 0);
                  setManualCacheHitPrice(selectedModel?.cacheReadPrice ?? weightedPricing?.inputPrice ?? 0);
                  setManualOutputPrice(selectedModel?.outputPrice || weightedPricing?.outputPrice || 0);
                }
                setPriceMode("manual");
              }}>手动假设售价</button>
            </div>
            <div className="field-group">
              <label>搜索模型<input value={modelQuery} onChange={(event) => setModelQuery(event.target.value)} placeholder="输入模型名称或 slug" /></label>
              <label>OpenRouter 模型<select value={selectedModelId} onChange={(event) => setSelectedModelId(event.target.value)}>{filteredModels.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.id}</option>)}</select></label>
            </div>
            {priceMode === "manual" ? (
              <div className="manual-price-grid">
                <label>Input Cache Miss<EditableNumberInput min={0} step={0.001} value={manualCacheMissPrice} onChange={setManualCacheMissPrice} /><small>USD / M tokens</small></label>
                <label>Input Cache Hit<EditableNumberInput min={0} step={0.001} value={manualCacheHitPrice} onChange={setManualCacheHitPrice} /><small>USD / M tokens</small></label>
                <label>Output<EditableNumberInput min={0} step={0.001} value={manualOutputPrice} onChange={setManualOutputPrice} /><small>USD / M tokens</small></label>
              </div>
            ) : priceError ? <p className="error">{priceError}。这不是 $0 定价；该模型目前无法用于收益计算，请稍后刷新、选择其他模型，或切换到手动假设售价。</p> : weightedLoading || !weightedPricing ? <p className="custom-notice"><span>正在查询</span> OpenRouter Effective Pricing 实时统计…</p> : (
              <div className="price-grid">
                <div><span>Weighted Avg 输入</span><strong>${inputPrice.toFixed(3)}</strong><small>/ M tokens</small></div>
                <div><span>Weighted Avg 输出</span><strong>${outputPrice.toFixed(3)}</strong><small>/ M tokens</small></div>
                <div><span>实际缓存命中</span><strong>{weightedPricing.cacheHitRate == null ? "—" : `${weightedPricing.cacheHitRate.toFixed(1)}%`}</strong><small>{weightedPricing.providerCount} 个活跃 Provider</small></div>
              </div>
            )}
            <div className="source-line"><span className="status-dot" />{priceMode === "manual" ? "手动假设，不随市场更新" : priceUpdated ? `查询于 ${new Date(priceUpdated).toLocaleTimeString("zh-CN")}` : "正在连接"}<span>·</span><span>{priceMode === "manual" ? `有效输入价 $${inputPrice.toFixed(3)} / M` : "OpenRouter Effective Pricing · 30 天滚动窗口"}</span><span>·</span><span>上下文 {compact.format(selectedModel?.contextLength || 0)}</span></div>
          </article>

          <article className="panel">
            <div className="panel-title"><span className="step">02</span><div><h2>推理性能</h2><p>填写与你的模型、负载与延迟目标一致的实测数据</p></div></div>
            <div className="inherited-model"><span>当前模型 · 继承自市场价格</span><strong>{selectedModel?.name || "正在读取模型"}</strong><small>{selectedModel?.id || "—"}</small><b>自定义实测</b></div>
            <div className="field-grid">
              <label>GPU 数量<EditableNumberInput min={1} max={1024} value={gpuCount} onChange={setGpuCount} /></label>
              <label>自定义单卡吞吐量（tok/s）<EditableNumberInput min={0} step={0.1} value={manualThroughput} onChange={setManualThroughput} /></label>
            </div>
            <div className="flow-card throughput-calculation">
              <div><span>单卡吞吐量</span><strong>{number.format(manualThroughput)}</strong><small>tok/s/GPU</small></div><b>×</b>
              <div><span>GPU 数量</span><strong>{gpuCount}</strong><small>cards</small></div><b>=</b>
              <div><span>集群总吞吐量</span><strong>{compact.format(totalThroughput)}</strong><small>tok/s</small></div>
            </div>
            <div className="equation-card output-price-card">
              <div><span>产出加权平均售价</span><strong>{hasWeightedPricing ? `$${weightedPrice.toFixed(3)}` : "—"} <small>/ M tokens</small></strong></div>
              <p>{hasWeightedPricing ? priceMode === "manual" ? `输入有效价 $${inputPrice.toFixed(3)}（Miss $${manualCacheMissPrice.toFixed(3)} / Hit $${manualCacheHitPrice.toFixed(3)} @ ${manualCacheHitRate}%）× ${inputRatio}% ＋ 输出 $${outputPrice.toFixed(3)} × ${outputRatio}%` : `Weighted Avg 输入 $${inputPrice.toFixed(3)} × ${inputRatio}% ＋ Weighted Avg 输出 $${outputPrice.toFixed(3)} × ${outputRatio}%` : "等待有效的市场价格或手动售价。"}</p>
            </div>
            <div className="benchmark-meta"><span>自定义实测 · 不受公开基准口径限制</span></div>
          </article>

          <article className="panel assumptions">
            <div className="panel-title"><span className="step">03</span><div><h2>经营假设</h2><p>拖动参数，结果即时更新</p></div></div>
            <Slider label="输入 Token 占比" value={inputRatio} min={0} max={99} unit="%" onChange={setInputRatio} />
            {priceMode === "manual" ? <Slider label="自定义 Cache Hit Rate" value={manualCacheHitRate} min={0} max={100} unit="%" onChange={setManualCacheHitRate} /> : null}
            <Slider label="需求利用率" value={demandUtilization} min={0} max={100} unit="%" onChange={setDemandUtilization} />
            <Slider label="每月运行时间" value={hoursPerMonth} min={1} max={744} unit=" h" onChange={setHoursPerMonth} />
          </article>

          <article className="panel cost-panel">
            <div className="panel-title"><span className="step">04</span><div><h2>成本结构</h2><p>按每张 GPU、每运行小时计提</p></div><strong className="cost-total">${costPerGpuHour.toFixed(2)} <small>/ GPU·h</small></strong></div>
            <div className="mode-switch cost-mode-switch" role="group" aria-label="成本录入模式">
              <button className={costMode === "breakdown" ? "active" : ""} onClick={() => setCostMode("breakdown")}>分项成本</button>
              <button className={costMode === "override" ? "active" : ""} onClick={() => setCostMode("override")}>直接覆写总成本</button>
            </div>
            <div className="field-grid cost-primary-inputs">
              {costMode === "override" ? <label>折合总成本（USD / GPU·小时）<EditableNumberInput min={0} step={0.01} value={overrideCostPerGpuHour} onChange={setOverrideCostPerGpuHour} /></label> : <label>分项成本合计（USD / GPU·小时）<input type="number" value={breakdownCostPerGpuHour.toFixed(2)} readOnly /></label>}
              <label>设备报废周期（年）<EditableNumberInput min={1} max={20} step={0.5} value={retirementYears} onChange={setRetirementYears} /><small className="field-help">默认 5 年，用于从基础设施小时成本反推设备投资</small></label>
            </div>
            <div className="field-grid cost-grid">
              {COST_ITEMS.map((item) => (
                <label className={`cost-field ${costMode === "override" ? "overridden" : ""}`} key={item.key}>
                  <span>{item.label}</span>
                  {costMode === "override" ? <strong className="cost-dash">—</strong> : <EditableNumberInput min={0} step={0.01} value={costs[item.key]} onChange={(value) => updateCost(item.key, value)} />}
                  <small>{costMode === "override" ? "已由折合总成本覆盖" : item.hint}</small>
                </label>
              ))}
            </div>
            <div className="cost-equation"><span>预计月度现金支出</span><strong>{money.format(monthlyOperatingCost)}</strong><small>${costPerGpuHour.toFixed(2)} × {gpuCount} GPUs × {number.format(hoursPerMonth)} h</small></div>
          </article>
        </div>

        <aside className="results-column">
          <div className="results-sticky">
            <div className="result-heading"><span>LIVE ECONOMIC OUTPUT</span><h2>Tokenomics</h2><p>Revenue · Cost · Profit · Breakeven</p></div>
            <div className="hero-metric"><span>预计月收入</span><strong>{hasWeightedPricing ? money.format(monthlyRevenue) : "价格不可用"}</strong><small>{hasWeightedPricing ? "USD / MONTH" : "等待 OpenRouter Weighted Average"}</small></div>
            <div className={`profit-hero ${monthlyGrossProfit < 0 ? "negative" : ""}`}>
              <div><span>预计月利润</span><strong>{hasWeightedPricing ? money.format(monthlyGrossProfit) : "—"}</strong></div>
              <div className="profit-ratio"><span>利润率</span><strong>{hasWeightedPricing ? `${grossMargin.toFixed(1)}%` : "—"}</strong></div>
              <small>月收入 {hasWeightedPricing ? money.format(monthlyRevenue) : "—"} − 月度成本 {money.format(monthlyOperatingCost)}</small>
            </div>
            <div className="metrics-grid">
              <MetricCard label="年化收入" value={hasWeightedPricing ? money.format(annualRevenue) : "—"} hint="当前假设 × 12" />
              <MetricCard label="收入 / GPU·小时" value={hasWeightedPricing ? `$${revenuePerGpuHour.toFixed(2)}` : "—"} hint="单位硬件产值" accent />
              <MetricCard label="有效输出吞吐量" value={`${compact.format(soldThroughput)} tok/s`} hint={`${demandUtilization}% 需求利用率`} />
              <MetricCard label="月输出 Token" value={compact.format(outputTokensMonth)} hint="由生成吞吐量决定" />
            </div>
            <div className="metrics-grid profit-grid">
              <MetricCard label="月度现金支出" value={money.format(monthlyOperatingCost)} hint={`${gpuCount} GPUs × ${number.format(hoursPerMonth)} h`} />
              <MetricCard label="利润 / GPU·小时" value={hasWeightedPricing ? `$${profitPerGpuHour.toFixed(2)}` : "—"} hint={hasWeightedPricing ? `年化利润 ${money.format(annualGrossProfit)}` : "等待有效价格"} />
              <MetricCard label="成本覆盖时间" value={hasWeightedPricing && costCoverageMinutes !== null ? `${costCoverageMinutes.toFixed(1)} 分钟` : "—"} hint={breakEvenUtilization === null ? "等待有效价格和吞吐量" : breakEvenUtilization <= 100 ? `满载销售口径 · 盈亏平衡利用率 ${breakEvenUtilization.toFixed(1)}%` : `需要 ${breakEvenUtilization.toFixed(1)}% 利用率，当前配置无法覆盖`} accent={breakEvenUtilization !== null && breakEvenUtilization <= 100} />
              <MetricCard label="收入 / 成本倍数" value={hasWeightedPricing && revenueCostMultiple !== null ? `${revenueCostMultiple.toFixed(2)}×` : "—"} hint="当前需求利用率下的 GPU 小时收入 / 成本" accent={revenueCostMultiple !== null && revenueCostMultiple >= 1} />
              <MetricCard
                label="回本周期"
                value={!hasWeightedPricing ? "—" : costMode === "override" ? "需分项成本" : paybackMonths === null ? "无法回本" : paybackMonths < 0.1 ? "< 0.1 个月" : `${paybackMonths.toFixed(1)} 个月`}
                hint={!hasWeightedPricing
                  ? "等待有效价格"
                  : costMode === "override"
                    ? "直接覆写无法区分设备折旧与现金成本"
                    : paybackMonths === null
                      ? "扣除现金运营成本后的月度现金流需大于 0"
                      : `隐含设备投资 ${money.format(impliedHardwareInvestment || 0)} · 月度回本现金流 ${money.format(monthlyPaybackCashFlow || 0)}`}
                accent={paybackMonths !== null}
                wide
              />
            </div>
            <div className="formula-note"><span>计算口径</span><p>推理吞吐量视为输出 Token 生成速度。月输出 Token 固定由吞吐量决定；月输入 Token = 月输出 Token × 输入占比 ÷ 输出占比。回本周期使用基础设施小时成本与设备报废周期反推隐含设备投资，月度回本现金流不再重复扣除该折旧项。</p></div>
          </div>
        </aside>
      </section>
      )}

      <footer>{businessMode === "llm" ? <><span>数据源：OpenRouter Effective Pricing（30 天 Weighted Average）· 推理性能由用户实测输入</span><span>{priceMode === "manual" ? "当前收益使用手动 Cache Hit / Miss 与 Output 售价假设。" : "输入 Weighted Average 已包含 OpenRouter 实际缓存效果，不再重复应用自定义缓存折扣。"}</span></> : <><span>场景来源：MiniMax H3 Video Generation Tokenomics · Sol-H3 benchmark</span><span>默认口径：768p · 5s · 8×B300；所有经营参数均可调整。</span></>}</footer>
    </main>
  );
}

type VideoEngine = "sglang" | "sol";

const VIDEO_ENGINES: Record<VideoEngine, { name: string; latency: number; note: string }> = {
  sglang: { name: "SGLang", latency: 19.04, note: "基准方案 · 19.04 秒/条" },
  sol: { name: "Sol-Engine", latency: 6.883, note: "加速方案 · 6.883 秒/条" },
};

function VideoCalculator() {
  const [engine, setEngine] = useState<VideoEngine>("sol");
  const [latencies, setLatencies] = useState<Record<VideoEngine, number>>({
    sglang: VIDEO_ENGINES.sglang.latency,
    sol: VIDEO_ENGINES.sol.latency,
  });
  const [gpuCount, setGpuCount] = useState(8);
  const [sellingPrice, setSellingPrice] = useState(0.4);
  const [utilization, setUtilization] = useState(100);
  const [acceptanceRate, setAcceptanceRate] = useState(100);
  const [hoursPerMonth, setHoursPerMonth] = useState(730);
  const [capex, setCapex] = useState(720_000);
  const [depreciationYears, setDepreciationYears] = useState(5);
  const [cashOpExPerGpuHour, setCashOpExPerGpuHour] = useState(1.29);

  const latency = latencies[engine];
  const clipsPerSystemHour = latency > 0 ? 3600 / latency : 0;
  const generatedClipsMonth = clipsPerSystemHour * hoursPerMonth * utilization / 100;
  const acceptedClipsMonth = generatedClipsMonth * acceptanceRate / 100;
  const monthlyRevenue = acceptedClipsMonth * sellingPrice;
  const revenuePerSystemHour = clipsPerSystemHour * acceptanceRate / 100 * sellingPrice;
  const monthlyCashOpEx = cashOpExPerGpuHour * gpuCount * hoursPerMonth;
  const monthlyDepreciation = depreciationYears > 0 ? capex / (depreciationYears * 12) : 0;
  const monthlyAccountingCost = monthlyCashOpEx + monthlyDepreciation;
  const monthlyAccountingProfit = monthlyRevenue - monthlyAccountingCost;
  const accountingGrossMargin = monthlyRevenue > 0 ? monthlyAccountingProfit / monthlyRevenue * 100 : 0;
  const monthlyCashContribution = monthlyRevenue - monthlyCashOpEx;
  const paybackMonths = monthlyCashContribution > 0 ? capex / monthlyCashContribution : null;
  const accountingCostPerClip = acceptedClipsMonth > 0 ? monthlyAccountingCost / acceptedClipsMonth : null;
  const baselineSpeedup = latency > 0 ? VIDEO_ENGINES.sglang.latency / latency : 0;
  const effectiveAcceptedClipsHour = clipsPerSystemHour * utilization / 100 * acceptanceRate / 100;

  const selectEngine = (nextEngine: VideoEngine) => {
    setEngine(nextEngine);
  };

  const updateLatency = (value: number) => {
    setLatencies((current) => ({ ...current, [engine]: Math.max(0, value) }));
  };

  return (
    <section className="workspace video-workspace">
      <div className="control-column">
        <article className="panel">
          <div className="panel-title"><span className="step">01</span><div><h2>视频模型与收入</h2><p>按验收通过的视频条数确认收入</p></div></div>
          <div className="inherited-model video-model-card"><span>视频生成模型</span><strong>MiniMax H3</strong><small>768p · 5 秒 · 文生视频场景</small><b>SCENARIO</b></div>
          <div className="field-grid">
            <label>销售价格（USD / 验收视频）<EditableNumberInput min={0} step={0.01} value={sellingPrice} onChange={setSellingPrice} /></label>
            <label>输出规格<input value="768p · 5s" readOnly /></label>
          </div>
          <div className="price-grid video-price-grid">
            <div><span>销售单价</span><strong>{moneyPrecise.format(sellingPrice)}</strong><small>/ accepted clip</small></div>
            <div><span>计费单位</span><strong>1 条</strong><small>验收通过的视频</small></div>
            <div><span>音视频规格</span><strong>768p</strong><small>5 秒输出</small></div>
          </div>
          <div className="source-line"><span className="status-dot" /><span>MiniMax H3 Tokenomics scenario</span><span>·</span><a href="https://nvlabs.github.io/Sana/Sol-Engine/H3/" target="_blank" rel="noreferrer">Sol-H3 benchmark ↗</a></div>
        </article>

        <article className="panel">
          <div className="panel-title"><span className="step">02</span><div><h2>生成性能</h2><p>端到端延迟决定整套系统每小时可产出的视频条数</p></div></div>
          <div className="mode-switch video-engine-switch" role="group" aria-label="视频推理引擎">
            {(Object.keys(VIDEO_ENGINES) as VideoEngine[]).map((key) => (
              <button key={key} className={engine === key ? "active" : ""} onClick={() => selectEngine(key)}>{VIDEO_ENGINES[key].name}<small>{VIDEO_ENGINES[key].note}</small></button>
            ))}
          </div>
          <div className="field-grid">
            <label>GPU 数量<EditableNumberInput min={1} max={1024} value={gpuCount} onChange={setGpuCount} /></label>
            <label>端到端延迟（秒 / 条）<EditableNumberInput min={0.001} step={0.001} value={latency} onChange={updateLatency} /></label>
          </div>
          <div className="flow-card throughput-calculation">
            <div><span>每小时秒数</span><strong>3,600</strong><small>seconds</small></div><b>÷</b>
            <div><span>单条延迟</span><strong>{decimal.format(latency)}</strong><small>seconds / clip</small></div><b>=</b>
            <div><span>系统每小时产能</span><strong>{number.format(clipsPerSystemHour)}</strong><small>clips / hour</small></div>
          </div>
          <div className="equation-card output-price-card">
            <div><span>相对 SGLang 加速</span><strong>{baselineSpeedup.toFixed(2)}×</strong></div>
            <p>SGLang 基准延迟 19.04 秒；当前 {VIDEO_ENGINES[engine].name} 延迟 {decimal.format(latency)} 秒。PDF 默认的 Sol-Engine 场景约为 2.77×。</p>
          </div>
          <div className="benchmark-meta"><span>8× NVIDIA B300 场景</span><span>公开 Sol-H3 页面：8×GB200</span><span>延迟可按实测覆盖</span></div>
        </article>

        <article className="panel assumptions video-assumptions">
          <div className="panel-title"><span className="step">03</span><div><h2>经营假设</h2><p>利用率与验收率共同决定可计费视频数量</p></div></div>
          <Slider label="系统利用率" value={utilization} min={0} max={100} unit="%" onChange={setUtilization} />
          <Slider label="视频验收率" value={acceptanceRate} min={0} max={100} unit="%" onChange={setAcceptanceRate} />
          <Slider label="每月运行时间" value={hoursPerMonth} min={1} max={744} unit=" h" onChange={setHoursPerMonth} />
        </article>

        <article className="panel cost-panel">
          <div className="panel-title"><span className="step">04</span><div><h2>资本与现金成本</h2><p>折旧用于会计单位成本；现金回本不重复扣除 CapEx</p></div><strong className="cost-total">{money.format(monthlyAccountingCost)} <small>/ month accounting</small></strong></div>
          <div className="field-grid video-cost-grid">
            <label>All-in CapEx（USD）<EditableNumberInput min={0} step={1000} value={capex} onChange={setCapex} /><small className="field-help">默认 $720K，包含基础设施 overhead</small></label>
            <label>折旧周期（年）<EditableNumberInput min={0.5} max={20} step={0.5} value={depreciationYears} onChange={setDepreciationYears} /></label>
            <label>现金运营成本（USD / GPU·小时）<EditableNumberInput min={0} step={0.01} value={cashOpExPerGpuHour} onChange={setCashOpExPerGpuHour} /></label>
            <label>硬件场景<input value={`${gpuCount}× NVIDIA B300`} readOnly /></label>
          </div>
          <div className="cost-equation"><span>预计月度现金运营支出</span><strong>{money.format(monthlyCashOpEx)}</strong><small>${cashOpExPerGpuHour.toFixed(2)} × {gpuCount} GPUs × {number.format(hoursPerMonth)} h；月折旧 {money.format(monthlyDepreciation)} 仅进入会计成本</small></div>
        </article>
      </div>

      <aside className="results-column">
        <div className="results-sticky">
          <div className="result-heading"><span>LIVE VIDEO ECONOMIC OUTPUT</span><h2>Video Tokenomics</h2><p>Clips · Revenue · Cost · Payback</p></div>
          <div className="hero-metric"><span>预计月收入</span><strong>{money.format(monthlyRevenue)}</strong><small>USD / MONTH · ACCEPTED CLIPS</small></div>
          <div className={`profit-hero ${monthlyAccountingProfit < 0 ? "negative" : ""}`}>
            <div><span>会计月度毛利润</span><strong>{money.format(monthlyAccountingProfit)}</strong></div>
            <div className="profit-ratio"><span>会计毛利率</span><strong>{accountingGrossMargin.toFixed(1)}%</strong></div>
            <small>月收入 {money.format(monthlyRevenue)} − 现金 OpEx {money.format(monthlyCashOpEx)} − 月折旧 {money.format(monthlyDepreciation)}</small>
          </div>
          <div className="metrics-grid">
            <MetricCard label="系统每小时产能" value={`${number.format(clipsPerSystemHour)} 条`} hint={`${VIDEO_ENGINES[engine].name} · ${decimal.format(latency)} 秒/条`} />
            <MetricCard label="系统小时收入" value={moneyPrecise.format(revenuePerSystemHour)} hint={`${moneyPrecise.format(sellingPrice)} × 产能 × ${acceptanceRate}% 验收率`} accent />
            <MetricCard label="有效计费产能" value={`${number.format(effectiveAcceptedClipsHour)} 条/h`} hint={`${utilization}% 利用率 × ${acceptanceRate}% 验收率`} />
            <MetricCard label="月验收视频" value={compact.format(acceptedClipsMonth)} hint={`生成 ${compact.format(generatedClipsMonth)} 条`} />
          </div>
          <div className="metrics-grid profit-grid">
            <MetricCard label="会计单条成本" value={accountingCostPerClip === null ? "—" : moneyPrecise.format(accountingCostPerClip)} hint="现金 OpEx + 五年折旧 ÷ 验收视频" />
            <MetricCard label="月度现金贡献" value={money.format(monthlyCashContribution)} hint={`收入 − 现金 OpEx ${money.format(monthlyCashOpEx)}`} accent={monthlyCashContribution > 0} />
            <MetricCard label="相对 SGLang 加速" value={`${baselineSpeedup.toFixed(2)}×`} hint="19.04 秒 ÷ 当前端到端延迟" accent={baselineSpeedup > 1} />
            <MetricCard label="会计月度成本" value={money.format(monthlyAccountingCost)} hint={`现金 ${money.format(monthlyCashOpEx)} + 折旧 ${money.format(monthlyDepreciation)}`} />
            <MetricCard
              label="现金回本周期"
              value={paybackMonths === null ? "无法回本" : paybackMonths < 0.1 ? "< 0.1 个月" : `${paybackMonths.toFixed(1)} 个月`}
              hint={paybackMonths === null ? "月度现金贡献需大于 0" : `${money.format(capex)} CapEx ÷ ${money.format(monthlyCashContribution)} 月度现金贡献`}
              accent={paybackMonths !== null}
              wide
            />
          </div>
          <div className="formula-note"><span>视频生成计算口径</span><p>每小时产能 = 3,600 ÷ 单条端到端延迟；月验收视频 = 每小时产能 × 每月运行时间 × 利用率 × 验收率。会计单条成本包含现金运营成本与直线折旧；现金回本使用初始 CapEx ÷（月收入 − 月现金 OpEx），避免重复扣除 CapEx。</p></div>
        </div>
      </aside>
    </section>
  );
}
