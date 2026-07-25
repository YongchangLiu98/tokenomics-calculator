import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type EffectivePricingResponse = {
  data?: {
    weightedInputPrice?: number;
    weightedOutputPrice?: number;
    weightedCacheHitRate?: number;
    providerSummaries?: unknown[];
  };
};

type EffectivePricing = NonNullable<EffectivePricingResponse["data"]>;

async function fetchEffectivePricing(permaslug: string) {
  const url = new URL("https://openrouter.ai/api/frontend/v1/stats/effective-pricing");
  url.searchParams.set("permaslug", permaslug);
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Token-Factory-Economics-Lab/1.0" },
    cache: "no-store",
  });
  if (!response.ok) return null;
  const payload = await response.json() as EffectivePricingResponse;
  return payload.data ?? null;
}

function hasWeightedData(data: EffectivePricing | null): data is EffectivePricing {
  return Boolean(
    data &&
    Number.isFinite(data.weightedInputPrice) &&
    Number.isFinite(data.weightedOutputPrice) &&
    data.providerSummaries?.length,
  );
}

export async function GET(request: NextRequest) {
  const model = request.nextUrl.searchParams.get("model")?.trim() ?? "";
  if (!model || !/^[a-zA-Z0-9._:/-]+$/.test(model)) {
    return NextResponse.json({ error: "Invalid model id" }, { status: 400 });
  }

  try {
    let resolvedModel = model;
    let data = await fetchEffectivePricing(model);

    if (!hasWeightedData(data)) {
      const endpointsUrl = `https://openrouter.ai/api/v1/models/${model}/endpoints`;
      const endpointsResponse = await fetch(endpointsUrl, {
        headers: { Accept: "application/json", "User-Agent": "Token-Factory-Economics-Lab/1.0" },
        cache: "no-store",
      });
      if (endpointsResponse.ok) {
        const endpointsPayload = await endpointsResponse.json() as { data?: { endpoints?: Array<{ name?: string }> } };
        const candidates = Array.from(new Set(
          (endpointsPayload.data?.endpoints ?? [])
            .map((endpoint) => endpoint.name?.split(" | ").at(-1)?.trim() ?? "")
            .filter((candidate) => candidate.includes("/") && candidate !== model),
        ));
        for (const candidate of candidates.slice(0, 8)) {
          const candidateData = await fetchEffectivePricing(candidate);
          if (hasWeightedData(candidateData)) {
            resolvedModel = candidate;
            data = candidateData;
            break;
          }
        }
      }
    }

    if (!hasWeightedData(data)) {
      return NextResponse.json({ error: "OpenRouter 当前未返回该模型的 Weighted Average 统计" }, { status: 404 });
    }

    return NextResponse.json({
      inputPrice: data.weightedInputPrice,
      outputPrice: data.weightedOutputPrice,
      cacheHitRate: Number.isFinite(data.weightedCacheHitRate) ? data.weightedCacheHitRate! * 100 : null,
      providerCount: data.providerSummaries?.length ?? 0,
      windowDays: 30,
      updatedAt: new Date().toISOString(),
      source: "OpenRouter Effective Pricing",
      resolvedModel,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "OpenRouter unavailable" }, { status: 502 });
  }
}
