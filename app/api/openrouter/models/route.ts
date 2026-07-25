import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type RawModel = {
  id: string;
  name: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string };
};

export async function GET() {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Accept: "application/json", "User-Agent": "Token-Factory-Economics-Lab/1.0" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`OpenRouter ${response.status}`);
    const payload = await response.json() as { data?: RawModel[] };
    const models = (payload.data ?? [])
      .filter((model) => Number(model.pricing?.prompt) >= 0 && Number(model.pricing?.completion) >= 0)
      .map((model) => ({
        id: model.id,
        name: model.name || model.id,
        inputPrice: Number(model.pricing?.prompt || 0) * 1_000_000,
        outputPrice: Number(model.pricing?.completion || 0) * 1_000_000,
        cacheReadPrice: model.pricing?.input_cache_read ? Number(model.pricing.input_cache_read) * 1_000_000 : null,
        contextLength: model.context_length || 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ models, updatedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "OpenRouter unavailable" }, { status: 502 });
  }
}
