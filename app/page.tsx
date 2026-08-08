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
type CostProfileId = "gb300" | "gb200" | "custom";
type CostMode = "breakdown" | "override";

type SharedCostSettings = {
  costProfile: CostProfileId;
  costMode: CostMode;
  overrideCostPerGpuHour: number;
  costs: Record<CostKey, number>;
  retirementYears: number;
  onSelectProfile: (profile: CostProfileId) => void;
  onCostModeChange: (mode: CostMode) => void;
  onOverrideCostChange: (value: number) => void;
  onCostChange: (key: CostKey, value: number) => void;
  onRetirementYearsChange: (value: number) => void;
};

const OPENROUTER_API = "https://openrouter.ai/api";
const ACCESS_HASH = process.env.NEXT_PUBLIC_ACCESS_HASH ?? "";
const ACCESS_SESSION_KEY = "tokenomics-calculator-access";

const COST_ITEMS: Array<{ key: CostKey; label: string; hint: string }> = [
  { key: "infrastructure", label: "硬件折旧 / CapEx 摊销", hint: "服务器、组网设备与冗余硬件的一次性投入摊销" },
  { key: "dataCenter", label: "数据中心成本", hint: "机柜租金、托管、带宽与数据中心服务费用" },
  { key: "power", label: "电力成本", hint: "电力消耗、制冷及电力合约成本" },
  { key: "operations", label: "运营成本", hint: "维保、人力、备件、软件支持与日常运维成本" },
  { key: "financing", label: "融资成本", hint: "利息与资本成本，不重复包含设备本金" },
];

const COST_PROFILES: Record<Exclude<CostProfileId, "custom">, {
  label: string;
  total: number;
  costs: Record<CostKey, number>;
}> = {
  gb300: {
    label: "GB300 NVL72",
    total: 3.6,
    costs: { infrastructure: 1.9, dataCenter: 0.1, power: 0.2, operations: 0.8, financing: 0.6 },
  },
  gb200: {
    label: "GB200 NVL72",
    total: 2.5,
    costs: { infrastructure: 1.3, dataCenter: 0.1, power: 0.2, operations: 0.5, financing: 0.4 },
  },
};

function copyProfileCosts(profileId: Exclude<CostProfileId, "custom">) {
  return { ...COST_PROFILES[profileId].costs };
}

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

function deriveManualInputPrices({
  effectiveInputPrice,
  cacheHitRate,
  catalogCacheMissPrice,
  catalogCacheHitPrice,
}: {
  effectiveInputPrice: number;
  cacheHitRate: number;
  catalogCacheMissPrice?: number;
  catalogCacheHitPrice?: number | null;
}) {
  const rawDiscountRatio = catalogCacheMissPrice && catalogCacheHitPrice != null
    ? catalogCacheHitPrice / catalogCacheMissPrice
    : 1;
  const discountRatio = Number.isFinite(rawDiscountRatio)
    ? Math.min(1, Math.max(0, rawDiscountRatio))
    : 1;
  const hitShare = Math.min(100, Math.max(0, cacheHitRate)) / 100;
  const weightedFactor = (1 - hitShare) + discountRatio * hitShare;
  const cacheMissPrice = weightedFactor > 0 ? effectiveInputPrice / weightedFactor : effectiveInputPrice;

  return {
    cacheMissPrice,
    cacheHitPrice: cacheMissPrice * discountRatio,
  };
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
  placeholder = "0",
  onChange,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number | "any";
  placeholder?: string;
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
      placeholder={placeholder}
      onFocus={() => setDraft(displayedValue)}
      onBlur={finishEditing}
      onChange={(event) => updateDraft(event.target.value)}
    />
  );
}

function ExportControls({ mode }: { mode: "llm" | "video" }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const exportPdf = () => {
    window.print();
  };

  const exportPng = async () => {
    const report = document.querySelector<HTMLElement>(".app-shell");
    if (!report) return;

    setExporting(true);
    setExportError("");
    report.classList.add("exporting-image");

    try {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      const { toPng } = await import("html-to-image");
      const width = report.scrollWidth;
      const height = report.scrollHeight;
      const pixelRatio = Math.max(1, Math.min(2, 12_000 / Math.max(width, height)));
      const dataUrl = await toPng(report, {
        backgroundColor: "#050705",
        cacheBust: true,
        height,
        pixelRatio,
        width,
        filter: (node) => !(node instanceof HTMLElement && node.classList.contains("export-controls")),
      });
      const link = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);
      link.download = `tokenomics-${mode === "llm" ? "llm" : "video-gen"}-${date}.png`;
      link.href = dataUrl;
      link.click();
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "图片生成失败，请重试");
    } finally {
      report.classList.remove("exporting-image");
      setExporting(false);
    }
  };

  return (
    <section className="export-controls" aria-label="导出报告">
      <div><strong>导出当前测算</strong><span>PDF 使用浏览器打印；PNG 在本地生成，不会上传数据。</span></div>
      <div className="export-actions">
        <button className="export-button export-pdf" type="button" disabled={exporting} onClick={exportPdf}>导出 PDF</button>
        <button className="export-button export-png" type="button" disabled={exporting} onClick={() => void exportPng()}>{exporting ? "正在生成 PNG…" : "导出 PNG"}</button>
      </div>
      {exportError ? <p className="export-error">{exportError}</p> : null}
    </section>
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

  const [inputRatio, setInputRatio] = useState(95);
  const [manualCacheMissPrice, setManualCacheMissPrice] = useState(0);
  const [manualCacheHitPrice, setManualCacheHitPrice] = useState(0);
  const [manualOutputPrice, setManualOutputPrice] = useState(0);
  const [manualCacheHitRate, setManualCacheHitRate] = useState(80);
  const [demandUtilization, setDemandUtilization] = useState(80);
  const [gpuCount, setGpuCount] = useState(8);
  const [hoursPerMonth, setHoursPerMonth] = useState(730);
  const [retirementYears, setRetirementYears] = useState(5);
  const [costProfile, setCostProfile] = useState<CostProfileId>("gb300");
  const [costMode, setCostMode] = useState<CostMode>("breakdown");
  const [overrideCostPerGpuHour, setOverrideCostPerGpuHour] = useState(COST_PROFILES.gb300.total);
  const [costs, setCosts] = useState<Record<CostKey, number>>(() => copyProfileCosts("gb300"));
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
  const costPerMillionOutputTokens = outputTokensMonth > 0
    ? monthlyOperatingCost / (outputTokensMonth / 1_000_000)
    : null;
  const monthlyInputRevenue = inputTokensMonth * inputPrice / 1_000_000;
  const breakEvenOutputPrice = outputTokensMonth > 0
    ? Math.max(0, (monthlyOperatingCost - monthlyInputRevenue) / (outputTokensMonth / 1_000_000))
    : null;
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
    setCostProfile("custom");
    setCosts((current) => ({ ...current, [key]: Math.max(0, value) }));
  };

  const selectCostProfile = (nextProfile: CostProfileId) => {
    setCostProfile(nextProfile);
    if (nextProfile === "custom") return;
    setCosts(copyProfileCosts(nextProfile));
    setOverrideCostPerGpuHour(COST_PROFILES[nextProfile].total);
  };

  const updateOverrideCost = (value: number) => {
    setOverrideCostPerGpuHour(value);
    setCostProfile("custom");
  };

  const enterManualPricing = () => {
    if (priceMode === "manual") return;
    if (weightedPricing) {
      const nextCacheHitRate = weightedPricing.cacheHitRate ?? manualCacheHitRate;
      const manualInputPrices = deriveManualInputPrices({
        effectiveInputPrice: weightedPricing.inputPrice,
        cacheHitRate: nextCacheHitRate,
        catalogCacheMissPrice: selectedModel?.inputPrice,
        catalogCacheHitPrice: selectedModel?.cacheReadPrice,
      });
      setManualCacheMissPrice(manualInputPrices.cacheMissPrice);
      setManualCacheHitPrice(manualInputPrices.cacheHitPrice);
      setManualOutputPrice(weightedPricing.outputPrice);
      setManualCacheHitRate(Math.min(100, Math.max(0, nextCacheHitRate)));
    } else {
      setManualCacheMissPrice(selectedModel?.inputPrice ?? 0);
      setManualCacheHitPrice(selectedModel?.cacheReadPrice ?? selectedModel?.inputPrice ?? 0);
      setManualOutputPrice(selectedModel?.outputPrice ?? 0);
    }
    setPriceMode("manual");
  };

  const sharedCostSettings: SharedCostSettings = {
    costProfile,
    costMode,
    overrideCostPerGpuHour,
    costs,
    retirementYears,
    onSelectProfile: selectCostProfile,
    onCostModeChange: setCostMode,
    onOverrideCostChange: updateOverrideCost,
    onCostChange: updateCost,
    onRetirementYearsChange: setRetirementYears,
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">T8$</span><div><strong>Tokenomics</strong><small>AI FACTORY ECONOMICS</small></div></div>
        <div className="topbar-actions">
          <span className="live-pill"><i /> {businessMode === "llm" ? "LIVE DATA" : "VIDEO GEN"}</span>
          {businessMode === "llm" ? <a href="https://openrouter.ai/models" target="_blank" rel="noreferrer">OpenRouter ↗</a> : <span>MiniMax H3</span>}
        </div>
      </header>

      <section className="hero">
        <div><span className="eyebrow">TOKENOMICS CALCULATOR // {businessMode === "llm" ? "LLM" : "VIDEO GEN"}</span><h1>{businessMode === "llm" ? "Measure every token." : "Price every clip."}<br /><em>Engineer the return.</em></h1></div>
        <p>{businessMode === "llm" ? "连接实时市场价格、推理吞吐与基础设施成本，把每张 GPU 的算力转化为可计算的收入、利润和盈亏平衡点。" : "用模型、清晰度、视频时长和每秒售价计算单条收入，再结合生成耗时、利用率与 GPU 成本测算利润和回本周期。"}</p>
      </section>

      <section className="product-mode-bar" aria-label="业务模式选择">
        <div><span>REVENUE MODEL</span><strong>选择收入计量方式</strong></div>
        <div className="product-mode-switch" role="group" aria-label="收入模式">
          <button className={businessMode === "llm" ? "active" : ""} onClick={() => setBusinessMode("llm")}><b>LLM</b><span>按 Token 收入</span></button>
          <button className={businessMode === "video" ? "active" : ""} onClick={() => setBusinessMode("video")}><b>Video Gen</b><span>按视频时长收入</span></button>
        </div>
      </section>

      {businessMode === "video" ? <VideoCalculator {...sharedCostSettings} /> : (
      <section className="workspace">
        <div className="control-column">
          <article className="panel">
            <div className="panel-title"><span className="step">01</span><div><h2>市场价格</h2><p>OpenRouter 过去 30 天 Weighted Average</p></div><button className="icon-button" onClick={() => { refreshPrices(); if (selectedModelId) refreshWeightedPricing(selectedModelId); }} disabled={priceLoading || weightedLoading} aria-label="刷新 OpenRouter Weighted Average">{priceLoading || weightedLoading ? "···" : "↻"}</button></div>
            <div className="mode-switch" role="group" aria-label="价格模式">
              <button className={priceMode === "market" ? "active" : ""} onClick={() => setPriceMode("market")}>OpenRouter Weighted Average</button>
              <button className={priceMode === "manual" ? "active" : ""} onClick={enterManualPricing}>使用当前价格手动调整</button>
            </div>
            <div className="field-group">
              <label>搜索模型<input value={modelQuery} onChange={(event) => setModelQuery(event.target.value)} placeholder="输入模型名称或 slug" /></label>
              <label>OpenRouter 模型<select value={selectedModelId} onChange={(event) => setSelectedModelId(event.target.value)}>{filteredModels.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.id}</option>)}</select></label>
            </div>
            {priceMode === "manual" ? <>
              <div className="manual-price-grid">
                <label>Input Cache Miss<EditableNumberInput min={0} step={0.001} value={manualCacheMissPrice} onChange={setManualCacheMissPrice} /><small>USD / M tokens</small></label>
                <label>Input Cache Hit<EditableNumberInput min={0} step={0.001} value={manualCacheHitPrice} onChange={setManualCacheHitPrice} /><small>USD / M tokens</small></label>
                <label>Output<EditableNumberInput min={0} step={0.001} value={manualOutputPrice} onChange={setManualOutputPrice} /><small>USD / M tokens</small></label>
                <label>Cache Hit Rate<EditableNumberInput min={0} max={100} step="any" placeholder="0.0" value={manualCacheHitRate} onChange={setManualCacheHitRate} /><small>% · 0–100</small></label>
              </div>
              <p className="custom-notice"><span>无损切换</span>初始 Cache Miss / Hit 按目录缓存折扣比例反推，确保有效输入价、收入与回本周期和切换前一致。</p>
            </> : priceError ? <p className="error">{priceError}。这不是 $0 定价；该模型目前无法用于收益计算，请稍后刷新、选择其他模型，或切换到手动假设售价。</p> : weightedLoading || !weightedPricing ? <p className="custom-notice"><span>正在查询</span> OpenRouter Effective Pricing 实时统计…</p> : (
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
            <Slider label="需求利用率" value={demandUtilization} min={0} max={100} unit="%" onChange={setDemandUtilization} />
            <Slider label="每月运行时间" value={hoursPerMonth} min={1} max={744} unit=" h" onChange={setHoursPerMonth} />
          </article>

          <article className="panel cost-panel">
            <div className="panel-title"><span className="step">04</span><div><h2>成本结构</h2><p>按每张 GPU、每运行小时计提</p></div><strong className="cost-total">${costPerGpuHour.toFixed(1)} <small>/ GPU·h</small></strong></div>
            <div className="mode-switch cost-mode-switch" role="group" aria-label="成本录入模式">
              <button className={costMode === "breakdown" ? "active" : ""} onClick={() => setCostMode("breakdown")}>分项成本</button>
              <button className={costMode === "override" ? "active" : ""} onClick={() => setCostMode("override")}>直接覆写总成本</button>
            </div>
            <div className="field-grid cost-primary-inputs">
              <label>成本 Profile<select value={costProfile} onChange={(event) => selectCostProfile(event.target.value as CostProfileId)}><option value="gb300">GB300 NVL72</option><option value="gb200">GB200 NVL72</option><option value="custom">自定义</option></select></label>
              {costMode === "override" ? <label>折合总成本（USD / GPU·小时）<EditableNumberInput min={0} step="any" placeholder="0.0" value={overrideCostPerGpuHour} onChange={updateOverrideCost} /></label> : <label>分项成本合计（USD / GPU·小时）<input type="number" value={breakdownCostPerGpuHour.toFixed(1)} readOnly /></label>}
              <label>设备报废周期（年）<EditableNumberInput min={1} max={20} step={0.5} value={retirementYears} onChange={setRetirementYears} /><small className="field-help">默认 5 年，用于从基础设施小时成本反推设备投资</small></label>
            </div>
            <div className="field-grid cost-grid">
              {COST_ITEMS.map((item) => (
                <label className={`cost-field ${costMode === "override" ? "overridden" : ""}`} key={item.key}>
                  <span>{item.label}</span>
                  {costMode === "override" ? <strong className="cost-dash">—</strong> : <EditableNumberInput min={0} step="any" placeholder="0.0" value={costs[item.key]} onChange={(value) => updateCost(item.key, value)} />}
                  <small>{costMode === "override" ? "已由折合总成本覆盖" : item.hint}</small>
                </label>
              ))}
            </div>
            <div className="cost-equation"><span>预计月度现金支出</span><strong>{money.format(monthlyOperatingCost)}</strong><small>${costPerGpuHour.toFixed(1)} × {gpuCount} GPUs × {number.format(hoursPerMonth)} h</small></div>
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
              <MetricCard label="每百万输出 Token 成本" value={costPerMillionOutputTokens === null ? "—" : `$${costPerMillionOutputTokens.toFixed(2)}`} hint="月度现金支出 ÷ 月输出 Token" accent={costPerMillionOutputTokens !== null} />
              <MetricCard label="利润 / GPU·小时" value={hasWeightedPricing ? `$${profitPerGpuHour.toFixed(2)}` : "—"} hint={hasWeightedPricing ? `年化利润 ${money.format(annualGrossProfit)}` : "等待有效价格"} />
              <MetricCard label="成本覆盖时间" value={hasWeightedPricing && costCoverageMinutes !== null ? `${costCoverageMinutes.toFixed(1)} 分钟` : "—"} hint={breakEvenUtilization === null ? "等待有效价格和吞吐量" : breakEvenUtilization <= 100 ? `满载销售口径 · 盈亏平衡利用率 ${breakEvenUtilization.toFixed(1)}%` : `需要 ${breakEvenUtilization.toFixed(1)}% 利用率，当前配置无法覆盖`} accent={breakEvenUtilization !== null && breakEvenUtilization <= 100} />
              <MetricCard label="收入 / 成本倍数" value={hasWeightedPricing && revenueCostMultiple !== null ? `${revenueCostMultiple.toFixed(2)}×` : "—"} hint="当前需求利用率下的 GPU 小时收入 / 成本" accent={revenueCostMultiple !== null && revenueCostMultiple >= 1} />
              <MetricCard label="Output 保本售价" value={!hasWeightedPricing || breakEvenOutputPrice === null ? "—" : `$${breakEvenOutputPrice.toFixed(2)} / M`} hint={breakEvenOutputPrice === null ? "等待有效输出" : breakEvenOutputPrice === 0 ? "Input 收入已经覆盖全部成本" : "实际 Output 售价低于此价格则亏损"} accent={breakEvenOutputPrice !== null && outputPrice >= breakEvenOutputPrice} />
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
            <div className="formula-note"><span>计算口径</span><p>推理吞吐量视为输出 Token 生成速度。月输出 Token 固定由吞吐量决定；月输入 Token = 月输出 Token × 输入占比 ÷ 输出占比。每百万输出 Token 成本 = 月度现金支出 ÷ 月输出 Token（百万）。Output 保本售价 =（月度成本 − Input 收入）÷ 月输出 Token（百万），最低为 $0。回本周期使用基础设施小时成本与设备报废周期用于反推隐含设备投资，月度回本现金流不再重复扣除该折旧项。</p></div>
          </div>
        </aside>
      </section>
      )}

      <footer>{businessMode === "llm" ? <><span>数据源：OpenRouter Effective Pricing（30 天 Weighted Average）· 推理性能由用户实测输入</span><span>{priceMode === "manual" ? "当前收益使用手动 Cache Hit / Miss 与 Output 售价假设。" : "输入 Weighted Average 已包含 OpenRouter 实际缓存效果，不再重复应用自定义缓存折扣。"}</span></> : <><span>Video Gen：MiniMax H3 · 2K $0.13/s · 768P $0.08/s</span><span>售价、耗时、GPU 与成本参数均可覆盖。</span></>}</footer>
      <ExportControls mode={businessMode} />
    </main>
  );
}

type VideoResolution = "2k" | "768p";
type VideoPriceMode = "perSecond" | "perClip";

const VIDEO_MODELS: Array<{
  id: string;
  name: string;
  prices: Record<VideoResolution, number>;
}> = [
  { id: "minimax-h3", name: "MiniMax H3", prices: { "2k": 0.13, "768p": 0.08 } },
];

const VIDEO_RESOLUTIONS: Array<{ id: VideoResolution; label: string }> = [
  { id: "2k", label: "2K" },
  { id: "768p", label: "768P" },
];
const VIDEO_BASELINE_GPU_COUNT = 8;

function VideoCalculator({
  costProfile,
  costMode,
  overrideCostPerGpuHour,
  costs,
  retirementYears,
  onSelectProfile,
  onCostModeChange,
  onOverrideCostChange,
  onCostChange,
  onRetirementYearsChange,
}: SharedCostSettings) {
  const [modelId, setModelId] = useState("minimax-h3");
  const [resolution, setResolution] = useState<VideoResolution>("768p");
  const [videoDuration, setVideoDuration] = useState(5);
  const [videoPriceMode, setVideoPriceMode] = useState<VideoPriceMode>("perSecond");
  const [pricePerSecond, setPricePerSecond] = useState(0.08);
  const [manualPricePerClip, setManualPricePerClip] = useState(0.4);
  const [generationTime, setGenerationTime] = useState(6.883);
  const [gpuCount, setGpuCount] = useState(8);
  const [utilization, setUtilization] = useState(100);
  const [acceptanceRate, setAcceptanceRate] = useState(100);
  const [hoursPerMonth, setHoursPerMonth] = useState(730);

  const selectedVideoModel = VIDEO_MODELS.find((model) => model.id === modelId) || VIDEO_MODELS[0];
  const resolutionLabel = VIDEO_RESOLUTIONS.find((item) => item.id === resolution)?.label || resolution;
  const sellingPrice = videoPriceMode === "perSecond" ? videoDuration * pricePerSecond : manualPricePerClip;
  const baselineClipsPerHour = generationTime > 0 ? 3600 / generationTime : 0;
  const gpuScale = gpuCount / VIDEO_BASELINE_GPU_COUNT;
  const clipsPerSystemHour = baselineClipsPerHour * gpuScale;
  const generatedClipsMonth = clipsPerSystemHour * hoursPerMonth * utilization / 100;
  const acceptedClipsMonth = generatedClipsMonth * acceptanceRate / 100;
  const monthlyRevenue = acceptedClipsMonth * sellingPrice;
  const revenuePerSystemHour = clipsPerSystemHour * acceptanceRate / 100 * sellingPrice;
  const breakdownCostPerGpuHour = Object.values(costs).reduce((sum, value) => sum + value, 0);
  const costPerGpuHour = costMode === "override" ? overrideCostPerGpuHour : breakdownCostPerGpuHour;
  const monthlyOperatingCost = costPerGpuHour * gpuCount * hoursPerMonth;
  const monthlyGrossProfit = monthlyRevenue - monthlyOperatingCost;
  const annualGrossProfit = monthlyGrossProfit * 12;
  const grossMargin = monthlyRevenue > 0 ? monthlyGrossProfit / monthlyRevenue * 100 : 0;
  const revenuePerGpuHour = gpuCount > 0 && hoursPerMonth > 0 ? monthlyRevenue / gpuCount / hoursPerMonth : 0;
  const profitPerGpuHour = gpuCount > 0 && hoursPerMonth > 0 ? monthlyGrossProfit / gpuCount / hoursPerMonth : 0;
  const costPerAcceptedClip = acceptedClipsMonth > 0 ? monthlyOperatingCost / acceptedClipsMonth : null;
  const effectiveAcceptedClipsHour = clipsPerSystemHour * utilization / 100 * acceptanceRate / 100;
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

  const selectModel = (nextModelId: string) => {
    const nextModel = VIDEO_MODELS.find((model) => model.id === nextModelId) || VIDEO_MODELS[0];
    setModelId(nextModel.id);
    setPricePerSecond(nextModel.prices[resolution]);
  };

  const selectResolution = (nextResolution: VideoResolution) => {
    setResolution(nextResolution);
    setPricePerSecond(selectedVideoModel.prices[nextResolution]);
  };

  const selectPriceMode = (nextMode: VideoPriceMode) => {
    if (nextMode === "perClip") {
      setManualPricePerClip(sellingPrice);
    }
    setVideoPriceMode(nextMode);
  };

  return (
    <section className="workspace video-workspace">
      <div className="control-column">
        <article className="panel">
          <div className="panel-title"><span className="step">01</span><div><h2>Video Gen 模型与收入</h2><p>模型和清晰度自动带出每秒单价，可手动覆盖</p></div></div>
          <div className="field-grid">
            <label>模型<select value={modelId} onChange={(event) => selectModel(event.target.value)}>{VIDEO_MODELS.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</select></label>
            <label>清晰度<select value={resolution} onChange={(event) => selectResolution(event.target.value as VideoResolution)}>{VIDEO_RESOLUTIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          </div>
          <div className="mode-switch cost-mode-switch" role="group" aria-label="Video Gen 售价模式">
            <button className={videoPriceMode === "perSecond" ? "active" : ""} onClick={() => selectPriceMode("perSecond")}>按秒定价</button>
            <button className={videoPriceMode === "perClip" ? "active" : ""} onClick={() => selectPriceMode("perClip")}>直接输入单条售价</button>
          </div>
          <div className="field-grid">
            <label>视频时长（秒）<EditableNumberInput min={0.1} step={0.1} value={videoDuration} onChange={setVideoDuration} /></label>
            {videoPriceMode === "perSecond"
              ? <label>每秒单价（USD / 秒）<EditableNumberInput min={0} step={0.01} value={pricePerSecond} onChange={setPricePerSecond} /><small className="field-help">选择模型或清晰度时自动填写，仍可手动修改</small></label>
              : <label>单条售价（USD / 条）<EditableNumberInput min={0} step={0.01} value={manualPricePerClip} onChange={setManualPricePerClip} /><small className="field-help">直接覆盖“时长 × 每秒单价”的结果</small></label>}
          </div>
          <div className="price-grid video-price-grid">
            <div><span>当前规格</span><strong>{resolutionLabel} · {number.format(videoDuration)}s</strong><small>{selectedVideoModel.name}</small></div>
            <div><span>每秒单价</span><strong>{videoPriceMode === "perSecond" ? moneyPrecise.format(pricePerSecond) : "手动覆盖"}</strong><small>{videoPriceMode === "perSecond" ? "/ second" : "不参与单条售价计算"}</small></div>
            <div><span>单条售价</span><strong>{moneyPrecise.format(sellingPrice)}</strong><small>{videoPriceMode === "perSecond" ? `${number.format(videoDuration)}s × ${moneyPrecise.format(pricePerSecond)}` : "direct input"}</small></div>
          </div>
          <div className="source-line"><span className="status-dot" /><span>List Price · MiniMax H3</span><span>·</span><span>2K $0.13/s</span><span>·</span><span>768P $0.08/s</span></div>
        </article>

        <article className="panel">
          <div className="panel-title"><span className="step">02</span><div><h2>生成性能</h2><p>使用当前实现的实测耗时计算系统产能</p></div></div>
          <div className="field-grid">
            <label>部署 GPU 数量<EditableNumberInput min={1} max={1024} value={gpuCount} onChange={setGpuCount} /></label>
            <label>基准耗时（秒 / 条）<EditableNumberInput min={0.001} step={0.001} value={generationTime} onChange={setGenerationTime} /><small className="field-help">默认实测基于 {VIDEO_BASELINE_GPU_COUNT} GPUs</small></label>
          </div>
          <div className="flow-card throughput-calculation">
            <div><span>基准组产能</span><strong>{number.format(baselineClipsPerHour)}</strong><small>clips / hour</small></div><b>×</b>
            <div><span>GPU 扩展倍率</span><strong>{number.format(gpuScale)}×</strong><small>{gpuCount} ÷ {VIDEO_BASELINE_GPU_COUNT}</small></div><b>=</b>
            <div><span>系统每小时产能</span><strong>{number.format(clipsPerSystemHour)}</strong><small>clips / hour</small></div>
          </div>
          <div className="benchmark-meta"><span>当前实现</span><span>基准配置 {VIDEO_BASELINE_GPU_COUNT} GPUs</span><span>按部署 GPU 数量线性扩展</span><span>耗时可按实测覆盖</span></div>
        </article>

        <article className="panel assumptions video-assumptions">
          <div className="panel-title"><span className="step">03</span><div><h2>经营假设</h2><p>利用率与验收率共同决定可计费视频数量</p></div></div>
          <Slider label="系统利用率" value={utilization} min={0} max={100} unit="%" onChange={setUtilization} />
          <Slider label="视频验收率" value={acceptanceRate} min={0} max={100} unit="%" onChange={setAcceptanceRate} />
          <Slider label="每月运行时间" value={hoursPerMonth} min={1} max={744} unit=" h" onChange={setHoursPerMonth} />
        </article>

        <article className="panel cost-panel">
          <div className="panel-title"><span className="step">04</span><div><h2>成本结构</h2><p>与 LLM 模式相同：按每张 GPU、每运行小时计提</p></div><strong className="cost-total">${costPerGpuHour.toFixed(1)} <small>/ GPU·h</small></strong></div>
          <div className="mode-switch cost-mode-switch" role="group" aria-label="Video Gen 成本录入模式">
            <button className={costMode === "breakdown" ? "active" : ""} onClick={() => onCostModeChange("breakdown")}>分项成本</button>
            <button className={costMode === "override" ? "active" : ""} onClick={() => onCostModeChange("override")}>直接覆写总成本</button>
          </div>
          <div className="field-grid cost-primary-inputs">
            <label>成本 Profile<select value={costProfile} onChange={(event) => onSelectProfile(event.target.value as CostProfileId)}><option value="gb300">GB300 NVL72</option><option value="gb200">GB200 NVL72</option><option value="custom">自定义</option></select></label>
            {costMode === "override" ? <label>折合总成本（USD / GPU·小时）<EditableNumberInput min={0} step="any" placeholder="0.0" value={overrideCostPerGpuHour} onChange={onOverrideCostChange} /></label> : <label>分项成本合计（USD / GPU·小时）<input type="number" value={breakdownCostPerGpuHour.toFixed(1)} readOnly /></label>}
            <label>设备报废周期（年）<EditableNumberInput min={1} max={20} step={0.5} value={retirementYears} onChange={onRetirementYearsChange} /><small className="field-help">用于从基础设施小时成本反推设备投资</small></label>
          </div>
          <div className="field-grid cost-grid">
            {COST_ITEMS.map((item) => (
              <label className={`cost-field ${costMode === "override" ? "overridden" : ""}`} key={item.key}>
                <span>{item.label}</span>
                {costMode === "override" ? <strong className="cost-dash">—</strong> : <EditableNumberInput min={0} step="any" placeholder="0.0" value={costs[item.key]} onChange={(value) => onCostChange(item.key, value)} />}
                <small>{costMode === "override" ? "已由折合总成本覆盖" : item.hint}</small>
              </label>
            ))}
          </div>
          <div className="cost-equation"><span>预计月度现金支出</span><strong>{money.format(monthlyOperatingCost)}</strong><small>${costPerGpuHour.toFixed(1)} × {gpuCount} GPUs × {number.format(hoursPerMonth)} h</small></div>
        </article>
      </div>

      <aside className="results-column">
        <div className="results-sticky">
          <div className="result-heading"><span>LIVE VIDEO GEN ECONOMIC OUTPUT</span><h2>Video Gen Tokenomics</h2><p>Clips · Revenue · Cost · Payback</p></div>
          <div className="hero-metric"><span>预计月收入</span><strong>{money.format(monthlyRevenue)}</strong><small>USD / MONTH · ACCEPTED CLIPS</small></div>
          <div className={`profit-hero ${monthlyGrossProfit < 0 ? "negative" : ""}`}>
            <div><span>预计月利润</span><strong>{money.format(monthlyGrossProfit)}</strong></div>
            <div className="profit-ratio"><span>利润率</span><strong>{grossMargin.toFixed(1)}%</strong></div>
            <small>月收入 {money.format(monthlyRevenue)} − 月度成本 {money.format(monthlyOperatingCost)}</small>
          </div>
          <div className="metrics-grid">
            <MetricCard label="系统每小时产能" value={`${number.format(clipsPerSystemHour)} 条`} hint={`${decimal.format(generationTime)} 秒/条 @ ${VIDEO_BASELINE_GPU_COUNT} GPUs · 扩展 ${number.format(gpuScale)}×`} />
            <MetricCard label="系统小时收入" value={moneyPrecise.format(revenuePerSystemHour)} hint={`${moneyPrecise.format(sellingPrice)} / 条 × ${acceptanceRate}% 验收率`} accent />
            <MetricCard label="单条售价" value={moneyPrecise.format(sellingPrice)} hint={videoPriceMode === "perSecond" ? `${number.format(videoDuration)} 秒 × ${moneyPrecise.format(pricePerSecond)} / 秒` : "直接输入"} />
            <MetricCard label="月验收视频" value={compact.format(acceptedClipsMonth)} hint={`生成 ${compact.format(generatedClipsMonth)} 条`} />
          </div>
          <div className="metrics-grid profit-grid">
            <MetricCard label="月度现金支出" value={money.format(monthlyOperatingCost)} hint={`${gpuCount} GPUs × ${number.format(hoursPerMonth)} h`} />
            <MetricCard label="利润 / GPU·小时" value={`$${profitPerGpuHour.toFixed(2)}`} hint={`年化利润 ${money.format(annualGrossProfit)}`} accent={profitPerGpuHour > 0} />
            <MetricCard label="每条视频成本" value={costPerAcceptedClip === null ? "—" : moneyPrecise.format(costPerAcceptedClip)} hint="月度成本 ÷ 月验收视频" />
            <MetricCard label="收入 / GPU·小时" value={`$${revenuePerGpuHour.toFixed(2)}`} hint={`${number.format(effectiveAcceptedClipsHour)} 条有效计费产能 / 系统小时`} accent />
            <MetricCard
              label="回本周期"
              value={costMode === "override" ? "需分项成本" : paybackMonths === null ? "无法回本" : paybackMonths < 0.1 ? "< 0.1 个月" : `${paybackMonths.toFixed(1)} 个月`}
              hint={costMode === "override"
                ? "直接覆写无法区分设备折旧与现金成本"
                : paybackMonths === null
                  ? "扣除现金运营成本后的月度现金流需大于 0"
                  : `隐含设备投资 ${money.format(impliedHardwareInvestment || 0)} · 月度回本现金流 ${money.format(monthlyPaybackCashFlow || 0)}`}
              accent={paybackMonths !== null}
              wide
            />
          </div>
          <div className="formula-note"><span>Video Gen 计算口径</span><p>按秒定价时，单条售价 = 视频时长 × 每秒单价；也可直接输入单条售价。基准组产能 = 3,600 ÷ 生成耗时；系统产能 = 基准组产能 × 部署 GPU 数量 ÷ {VIDEO_BASELINE_GPU_COUNT}。月验收视频 = 系统产能 × 运行时间 × 利用率 × 验收率。当前按 GPU 数量线性扩展，实际部署可通过覆盖基准耗时反映扩展效率。</p></div>
        </div>
      </aside>
    </section>
  );
}
