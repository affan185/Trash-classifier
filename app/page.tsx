"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ChangeEvent,
} from "react";

type Category = "Trash" | "Recyclable" | "Compost";
type Tab = "video" | "photo" | "camera";

interface ClassifyResult {
  category: Category;
  reason: string;
}

interface FrameItem {
  index: number;
  dataUrl: string;
  status: "pending" | "loading" | "done" | "error";
  result?: ClassifyResult;
  error?: string;
}

interface FinalResult {
  category: Category;
  reason: string;
  confidencePct: number;
  totalFrames: number;
  agreedFrames: number;
  votes?: Record<Category, number>;
  mode: "video" | "photo" | "camera";
}

interface UiError {
  message: string;
  variant: "error" | "rateLimit";
  scope?: "daily" | "perMinute";
  retryAfterSec?: number | null;
}

class ClassifyError extends Error {
  status: number;
  code?: string;
  scope?: "daily" | "perMinute";
  retryAfterSec?: number | null;
  constructor(opts: {
    message: string;
    status: number;
    code?: string;
    scope?: "daily" | "perMinute";
    retryAfterSec?: number | null;
  }) {
    super(opts.message);
    this.name = "ClassifyError";
    this.status = opts.status;
    this.code = opts.code;
    this.scope = opts.scope;
    this.retryAfterSec = opts.retryAfterSec ?? null;
  }
}

function toUiError(err: unknown): UiError {
  if (err instanceof ClassifyError && err.status === 429) {
    return {
      message: err.message,
      variant: "rateLimit",
      scope: err.scope,
      retryAfterSec: err.retryAfterSec ?? null,
    };
  }
  return {
    message: err instanceof Error ? err.message : "Something went wrong.",
    variant: "error",
  };
}

const CATEGORY_META: Record<
  Category,
  { emoji: string; label: string; classes: string; bar: string; chip: string }
> = {
  Trash: {
    emoji: "🗑️",
    label: "Trash",
    classes:
      "bg-red-50 border-red-200 text-red-700 dark:bg-red-950/40 dark:border-red-900 dark:text-red-300",
    bar: "bg-red-500",
    chip:
      "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  },
  Recyclable: {
    emoji: "♻️",
    label: "Recyclable",
    classes:
      "bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950/40 dark:border-blue-900 dark:text-blue-300",
    bar: "bg-blue-500",
    chip:
      "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
  },
  Compost: {
    emoji: "🌿",
    label: "Compost",
    classes:
      "bg-green-50 border-green-200 text-green-700 dark:bg-green-950/40 dark:border-green-900 dark:text-green-300",
    bar: "bg-green-500",
    chip:
      "bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-300",
  },
};

const FRAME_COUNT = 4;

async function fileToBase64(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Failed to read file."));
        return;
      }
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Read error."));
    reader.readAsDataURL(file);
  });
}

async function classifyImage(
  imageBase64: string,
  mimeType: string
): Promise<ClassifyResult> {
  const res = await fetch("/api/classify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageBase64, mimeType }),
  });
  if (!res.ok) {
    const data: {
      error?: string;
      code?: string;
      scope?: "daily" | "perMinute";
      retryAfterSec?: number | null;
    } = await res.json().catch(() => ({}));
    throw new ClassifyError({
      message: data?.error ?? `Request failed with status ${res.status}`,
      status: res.status,
      code: data?.code,
      scope: data?.scope,
      retryAfterSec: data?.retryAfterSec ?? null,
    });
  }
  return (await res.json()) as ClassifyResult;
}

function dataUrlToBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

async function extractFrames(file: File, count: number): Promise<string[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        if (!isFinite(video.duration) || video.duration <= 0) {
          reject(new Error("Could not read video duration."));
          return;
        }
        resolve();
      };
      video.addEventListener("loadedmetadata", onLoaded, { once: true });
      video.addEventListener("error", () =>
        reject(new Error("Failed to load video."))
      );
    });

    const duration = video.duration;
    const targetWidth = Math.min(640, video.videoWidth || 640);
    const ratio = video.videoWidth ? targetWidth / video.videoWidth : 1;
    const targetHeight = Math.round((video.videoHeight || 360) * ratio);

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported.");

    const frames: string[] = [];
    for (let i = 0; i < count; i++) {
      const t =
        count === 1 ? duration / 2 : (duration * (i + 0.5)) / count;
      const time = Math.min(Math.max(t, 0), Math.max(duration - 0.05, 0));

      await new Promise<void>((resolve, reject) => {
        const onSeeked = () => {
          video.removeEventListener("seeked", onSeeked);
          resolve();
        };
        const onErr = () => {
          video.removeEventListener("error", onErr);
          reject(new Error("Failed while seeking video."));
        };
        video.addEventListener("seeked", onSeeked);
        video.addEventListener("error", onErr, { once: true });
        try {
          video.currentTime = time;
        } catch (e) {
          reject(e instanceof Error ? e : new Error("Seek failed."));
        }
      });

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      frames.push(canvas.toDataURL("image/jpeg", 0.85));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
    video.src = "";
  }
}

function tallyVotes(
  results: ClassifyResult[]
): { winner: Category; votes: Record<Category, number> } {
  const votes: Record<Category, number> = {
    Trash: 0,
    Recyclable: 0,
    Compost: 0,
  };
  for (const r of results) votes[r.category]++;
  let winner: Category = "Trash";
  let max = -1;
  (Object.keys(votes) as Category[]).forEach((k) => {
    if (votes[k] > max) {
      max = votes[k];
      winner = k;
    }
  });
  return { winner, votes };
}

export default function Page() {
  const [tab, setTab] = useState<Tab>("video");

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Trash Classifier
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 sm:text-base">
          Upload a video or photo, or use your camera. We&apos;ll sort it into
          Trash, Recyclable, or Compost using Gemini 1.5 Flash.
        </p>
      </header>

      <nav className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {(["video", "photo", "camera"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-lg px-3 py-2 text-sm font-medium capitalize transition ${
              tab === t
                ? "bg-slate-900 text-white shadow dark:bg-white dark:text-slate-900"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            {t}
          </button>
        ))}
      </nav>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        {tab === "video" && <VideoTab />}
        {tab === "photo" && <PhotoTab />}
        {tab === "camera" && <CameraTab />}
      </section>

      <footer className="text-center text-xs text-slate-500 dark:text-slate-500">
        Powered by Gemini 1.5 Flash · Educational use only
      </footer>
    </main>
  );
}

function Dropzone({
  accept,
  label,
  helper,
  onFile,
}: {
  accept: string;
  label: string;
  helper: string;
  onFile: (file: File) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onFile(file);
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      onClick={() => inputRef.current?.click()}
      className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-center transition ${
        dragOver
          ? "border-slate-900 bg-slate-50 dark:border-white dark:bg-slate-800"
          : "border-slate-300 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-600"
      }`}
    >
      <div className="text-3xl">⬆️</div>
      <div className="text-base font-medium">{label}</div>
      <div className="text-xs text-slate-500 dark:text-slate-400">{helper}</div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={handleChange}
      />
    </div>
  );
}

function ErrorBox({ error }: { error: UiError }) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(
    error.variant === "rateLimit" && error.retryAfterSec
      ? error.retryAfterSec
      : null
  );

  useEffect(() => {
    if (error.variant !== "rateLimit" || !error.retryAfterSec) {
      setSecondsLeft(null);
      return;
    }
    setSecondsLeft(error.retryAfterSec);
    const id = setInterval(() => {
      setSecondsLeft((s) => {
        if (s === null) return null;
        if (s <= 1) {
          clearInterval(id);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [error.variant, error.retryAfterSec]);

  if (error.variant === "rateLimit") {
    const isDaily = error.scope === "daily";
    const headline = isDaily ? "Daily quota exhausted" : "Rate limit hit";
    const detail = isDaily
      ? "Your free-tier Gemini quota for today is used up. It resets at midnight Pacific."
      : secondsLeft && secondsLeft > 0
        ? `Try again in ${secondsLeft}s.`
        : "Try again in a few seconds.";

    return (
      <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <span className="text-lg leading-none">⏳</span>
        <div className="flex flex-col gap-1">
          <span className="font-semibold">{headline}</span>
          <span className="text-xs opacity-90">{detail}</span>
          <span className="text-xs opacity-75">
            Tip: switch models in <code>.env.local</code> via{" "}
            <code>GEMINI_MODEL=gemini-2.0-flash</code>, or enable billing on
            your API key for much higher limits.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
      {error.message}
    </div>
  );
}

function ResetButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
    >
      Classify another
    </button>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
    >
      {children}
    </button>
  );
}

function ResultCard({ result }: { result: FinalResult }) {
  const meta = CATEGORY_META[result.category];
  const confidenceLine =
    result.mode === "video"
      ? `${result.confidencePct}% of frames agreed · ${result.totalFrames} frames`
      : "Single image analysis";

  return (
    <div
      className={`flex flex-col gap-4 rounded-xl border p-5 ${meta.classes}`}
    >
      <div className="flex items-center gap-4">
        <div className="text-5xl sm:text-6xl">{meta.emoji}</div>
        <div className="flex flex-col">
          <div className="text-2xl font-bold sm:text-3xl">{meta.label}</div>
          <div className="text-xs opacity-80 sm:text-sm">{confidenceLine}</div>
        </div>
      </div>

      {result.mode === "video" && result.votes && (
        <div className="flex flex-col gap-2">
          {(Object.keys(result.votes) as Category[]).map((cat) => {
            const count = result.votes![cat];
            const pct = Math.round((count / result.totalFrames) * 100);
            const m = CATEGORY_META[cat];
            return (
              <div key={cat} className="flex items-center gap-2">
                <span className="w-24 text-xs font-medium">{cat}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                  <div
                    className={`h-full ${m.bar} transition-all`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="w-12 text-right text-xs tabular-nums">
                  {count}/{result.totalFrames}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-sm leading-relaxed">{result.reason}</p>
    </div>
  );
}

/* ────────────────────────────  VIDEO TAB  ──────────────────────────── */

function VideoTab() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [frames, setFrames] = useState<FrameItem[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [final, setFinal] = useState<FinalResult | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFile = (f: File) => {
    setError(null);
    setFinal(null);
    setFrames([]);
    setFile(f);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(f));
  };

  const reset = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setFrames([]);
    setFinal(null);
    setError(null);
    setRunning(false);
  };

  const completedCount = frames.filter(
    (f) => f.status === "done" || f.status === "error"
  ).length;
  const progressPct = frames.length
    ? Math.round((completedCount / frames.length) * 100)
    : 0;

  const handleClassify = async () => {
    if (!file) return;
    setError(null);
    setFinal(null);
    setRunning(true);

    try {
      const dataUrls = await extractFrames(file, FRAME_COUNT);
      const initial: FrameItem[] = dataUrls.map((dataUrl, index) => ({
        index,
        dataUrl,
        status: "loading",
      }));
      setFrames(initial);

      const settled = await Promise.all(
        initial.map(async (frame) => {
          try {
            const result = await classifyImage(
              dataUrlToBase64(frame.dataUrl),
              "image/jpeg"
            );
            setFrames((prev) =>
              prev.map((f) =>
                f.index === frame.index
                  ? { ...f, status: "done", result }
                  : f
              )
            );
            return { ok: true as const, result };
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed";
            setFrames((prev) =>
              prev.map((f) =>
                f.index === frame.index
                  ? { ...f, status: "error", error: msg }
                  : f
              )
            );
            return { ok: false as const, error: err };
          }
        })
      );

      const successResults = settled
        .filter((s): s is { ok: true; result: ClassifyResult } => s.ok)
        .map((s) => s.result);

      if (successResults.length === 0) {
        const rateLimitErr = settled
          .map((s) => (!s.ok ? s.error : null))
          .find(
            (e): e is ClassifyError =>
              e instanceof ClassifyError && e.status === 429
          );
        if (rateLimitErr) throw rateLimitErr;
        throw new Error("All frames failed to classify.");
      }

      const rateLimitedFrames = settled.filter(
        (s) => !s.ok && s.error instanceof ClassifyError && s.error.status === 429
      ).length;
      if (rateLimitedFrames > 0) {
        const firstRl = settled
          .map((s) => (!s.ok ? s.error : null))
          .find(
            (e): e is ClassifyError =>
              e instanceof ClassifyError && e.status === 429
          );
        setError({
          message: `${rateLimitedFrames}/${FRAME_COUNT} frames were rate-limited. Result is based on the ${successResults.length} that succeeded.`,
          variant: "rateLimit",
          scope: firstRl?.scope,
          retryAfterSec: firstRl?.retryAfterSec ?? null,
        });
      }

      const { winner, votes } = tallyVotes(successResults);
      const agreed = votes[winner];
      const reason =
        successResults.find((r) => r.category === winner)?.reason ??
        "No explanation available.";

      setFinal({
        category: winner,
        reason,
        confidencePct: Math.round((agreed / FRAME_COUNT) * 100),
        totalFrames: FRAME_COUNT,
        agreedFrames: agreed,
        votes,
        mode: "video",
      });
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!file && (
        <Dropzone
          accept="video/mp4,video/quicktime,video/webm,video/*"
          label="Drop a video or click to upload"
          helper="MP4, MOV, or WebM"
          onFile={handleFile}
        />
      )}

      {file && previewUrl && (
        <video
          src={previewUrl}
          controls
          className="w-full rounded-xl border border-slate-200 bg-black dark:border-slate-800"
        />
      )}

      {error && <ErrorBox error={error} />}

      {frames.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>
              Analyzing frames… {completedCount}/{frames.length}
            </span>
            <span className="tabular-nums">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full bg-slate-900 transition-all dark:bg-white"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {frames.map((f) => (
              <FrameThumbnail key={f.index} frame={f} />
            ))}
          </div>
        </div>
      )}

      {final && <ResultCard result={final} />}

      <div className="flex flex-wrap items-center gap-3">
        {file && !final && (
          <PrimaryButton onClick={handleClassify} disabled={running}>
            {running ? "Classifying…" : "Classify"}
          </PrimaryButton>
        )}
        {file && <ResetButton onClick={reset} />}
      </div>
    </div>
  );
}

function FrameThumbnail({ frame }: { frame: FrameItem }) {
  const meta = frame.result ? CATEGORY_META[frame.result.category] : null;
  return (
    <div className="relative overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={frame.dataUrl} alt="frame" className="aspect-video w-full object-cover" />
      {frame.status === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 text-[10px] font-medium text-white">
          Analyzing…
        </div>
      )}
      {frame.status === "done" && meta && (
        <div
          className={`absolute bottom-1 left-1 right-1 rounded-md px-1.5 py-0.5 text-center text-[10px] font-semibold ${meta.chip}`}
        >
          {meta.emoji} {meta.label}
        </div>
      )}
      {frame.status === "error" && (
        <div className="absolute bottom-1 left-1 right-1 rounded-md bg-red-500 px-1.5 py-0.5 text-center text-[10px] font-semibold text-white">
          Error
        </div>
      )}
    </div>
  );
}

/* ────────────────────────────  PHOTO TAB  ──────────────────────────── */

function PhotoTab() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [final, setFinal] = useState<FinalResult | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFile = (f: File) => {
    setError(null);
    setFinal(null);
    setFile(f);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(f));
  };

  const reset = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setFinal(null);
    setError(null);
    setRunning(false);
  };

  const handleClassify = async () => {
    if (!file) return;
    setError(null);
    setFinal(null);
    setRunning(true);
    try {
      const base64 = await fileToBase64(file);
      const mimeType = file.type || "image/jpeg";
      const result = await classifyImage(base64, mimeType);
      setFinal({
        category: result.category,
        reason: result.reason,
        confidencePct: 100,
        totalFrames: 1,
        agreedFrames: 1,
        mode: "photo",
      });
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!file && (
        <Dropzone
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*"
          label="Drop a photo or click to upload"
          helper="JPG, PNG, WebP, or HEIC"
          onFile={handleFile}
        />
      )}

      {file && previewUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={previewUrl}
          alt="preview"
          className="w-full rounded-xl border border-slate-200 object-contain dark:border-slate-800"
          style={{ maxHeight: "60vh" }}
        />
      )}

      {error && <ErrorBox error={error} />}
      {final && <ResultCard result={final} />}

      <div className="flex flex-wrap items-center gap-3">
        {file && !final && (
          <PrimaryButton onClick={handleClassify} disabled={running}>
            {running ? "Classifying…" : "Classify"}
          </PrimaryButton>
        )}
        {file && <ResetButton onClick={reset} />}
      </div>
    </div>
  );
}

/* ────────────────────────────  CAMERA TAB  ─────────────────────────── */

function CameraTab() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [active, setActive] = useState(false);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [final, setFinal] = useState<FinalResult | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async () => {
    setError(null);
    setFinal(null);
    setSnapshot(null);
    try {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        throw new Error("Camera API is not supported in this browser.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setActive(true);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not access camera.";
      if (
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")
      ) {
        setError({
          message:
            "Camera access was denied. Please allow camera permissions and try again.",
          variant: "error",
        });
      } else {
        setError({ message: msg, variant: "error" });
      }
    }
  };

  const takePhoto = () => {
    const video = videoRef.current;
    if (!video) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) {
      setError({
        message: "Camera not ready yet, try again in a moment.",
        variant: "error",
      });
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError({ message: "Canvas not supported.", variant: "error" });
      return;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    setSnapshot(dataUrl);
    stopCamera();
  };

  const handleClassify = async () => {
    if (!snapshot) return;
    setError(null);
    setFinal(null);
    setRunning(true);
    try {
      const result = await classifyImage(
        dataUrlToBase64(snapshot),
        "image/jpeg"
      );
      setFinal({
        category: result.category,
        reason: result.reason,
        confidencePct: 100,
        totalFrames: 1,
        agreedFrames: 1,
        mode: "camera",
      });
    } catch (err) {
      setError(toUiError(err));
    } finally {
      setRunning(false);
    }
  };

  const reset = () => {
    setSnapshot(null);
    setFinal(null);
    setError(null);
    setRunning(false);
  };

  return (
    <div className="flex flex-col gap-4">
      {!active && !snapshot && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
          <div className="text-3xl">📷</div>
          <div className="text-base font-medium">Use your camera</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            We&apos;ll ask for permission to access your device camera.
          </div>
          <PrimaryButton onClick={startCamera}>Start camera</PrimaryButton>
        </div>
      )}

      {active && (
        <div className="flex flex-col gap-3">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full rounded-xl border border-slate-200 bg-black dark:border-slate-800"
          />
          <div className="flex flex-wrap gap-3">
            <PrimaryButton onClick={takePhoto}>Take photo</PrimaryButton>
            <button
              onClick={stopCamera}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              Stop
            </button>
          </div>
        </div>
      )}

      {snapshot && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={snapshot}
          alt="snapshot"
          className="w-full rounded-xl border border-slate-200 object-contain dark:border-slate-800"
          style={{ maxHeight: "60vh" }}
        />
      )}

      {error && <ErrorBox error={error} />}
      {final && <ResultCard result={final} />}

      <div className="flex flex-wrap items-center gap-3">
        {snapshot && !final && (
          <PrimaryButton onClick={handleClassify} disabled={running}>
            {running ? "Classifying…" : "Classify"}
          </PrimaryButton>
        )}
        {snapshot && <ResetButton onClick={reset} />}
      </div>
    </div>
  );
}
