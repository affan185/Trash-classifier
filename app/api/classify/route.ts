import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Category = "Trash" | "Recyclable" | "Compost";

interface ClassifyResponse {
  category: Category;
  reason: string;
}

const PROMPT =
  'Look at this image. Identify any waste or trash item visible. Classify it into exactly one of: Trash, Recyclable, or Compost. Respond ONLY with valid JSON, no markdown. Format: {"category":"Recyclable","reason":"One sentence explanation"}. If no trash is visible, default to Trash.';

function normalizeCategory(value: unknown): Category {
  if (typeof value !== "string") return "Trash";
  const v = value.trim().toLowerCase();
  if (v.startsWith("recycl")) return "Recyclable";
  if (v.startsWith("compost")) return "Compost";
  return "Trash";
}

function stripJsonFences(text: string): string {
  let t = text.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/```$/g, "").trim();
  }
  const first = t.indexOf("{");
  const last = t.lastIndexOf("}");
  if (first !== -1 && last !== -1 && last > first) {
    t = t.slice(first, last + 1);
  }
  return t;
}

export async function POST(req: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "Server is missing GEMINI_API_KEY environment variable." },
        { status: 500 }
      );
    }

    const body = (await req.json()) as {
      imageBase64?: string;
      mimeType?: string;
    };

    const imageBase64 = body?.imageBase64;
    const mimeType = body?.mimeType ?? "image/jpeg";

    if (!imageBase64 || typeof imageBase64 !== "string") {
      return NextResponse.json(
        { error: "Missing imageBase64 in request body." },
        { status: 400 }
      );
    }

    const cleanBase64 = imageBase64.includes(",")
      ? imageBase64.split(",").pop() ?? ""
      : imageBase64;

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelName =
      process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
    const model = genAI.getGenerativeModel({
      model: modelName,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.2,
      },
    });

    const result = await model.generateContent([
      { text: PROMPT },
      {
        inlineData: {
          data: cleanBase64,
          mimeType,
        },
      },
    ]);

    const text = result.response.text();
    const cleaned = stripJsonFences(text);

    let parsed: { category?: unknown; reason?: unknown } = {};
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      parsed = { category: "Trash", reason: "Could not parse model response." };
    }

    const response: ClassifyResponse = {
      category: normalizeCategory(parsed.category),
      reason:
        typeof parsed.reason === "string" && parsed.reason.trim().length > 0
          ? parsed.reason.trim()
          : "No explanation provided.",
    };

    return NextResponse.json(response);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unknown server error.";

    const isRateLimit =
      /\b429\b|RESOURCE_EXHAUSTED|Too Many Requests|quota/i.test(message);

    if (isRateLimit) {
      const isDaily = /PerDay|generate_content_free_tier_requests/i.test(
        message
      );

      let retryAfterSec: number | null = null;
      const retryDelayMatch = message.match(
        /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i
      );
      const retryInMatch = message.match(
        /retry in (\d+(?:\.\d+)?)\s*s/i
      );
      if (retryDelayMatch) retryAfterSec = Math.ceil(parseFloat(retryDelayMatch[1]));
      else if (retryInMatch) retryAfterSec = Math.ceil(parseFloat(retryInMatch[1]));

      return NextResponse.json(
        {
          error: isDaily
            ? "Daily quota exhausted for this Gemini model. The free tier resets at midnight Pacific."
            : "Rate limit hit. Please wait a moment and try again.",
          code: "RATE_LIMIT",
          scope: isDaily ? "daily" : "perMinute",
          retryAfterSec,
        },
        {
          status: 429,
          headers: retryAfterSec
            ? { "Retry-After": String(retryAfterSec) }
            : undefined,
        }
      );
    }

    return NextResponse.json(
      { error: `Classification failed: ${message}`, code: "ERROR" },
      { status: 500 }
    );
  }
}
