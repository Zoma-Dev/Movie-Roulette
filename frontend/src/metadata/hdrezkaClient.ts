import type { ItemExternalLinks, ItemMetadata, ItemRatings } from "../collection";

export type LookupStatus = "found" | "not_found" | "error";
export interface HdrezkaLookupResult {
  status: LookupStatus;
  metadata?: ItemMetadata;
  error?: string;
}

export interface LookupOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

function failure(error: string): HdrezkaLookupResult {
  return { status: "error", error };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPath(value: unknown): value is string {
  if (typeof value !== "string" || !/^\/[^/]/.test(value) || /[\s\\]/.test(value)) return false;
  // Match the backend's path-segment check, allowing dots inside a film slug.
  try {
    const path = decodeURIComponent(value.split(/[?#]/, 1)[0]!);
    return !path.split("/").some(part => part === "." || part === "..");
  } catch {
    return false;
  }
}

function isWebUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value) && URL.canParse(value);
}

function normalizeMetadata(raw: unknown): ItemMetadata | undefined {
  if (!isRecord(raw) || !isPath(raw.hdrezkaPath)) return undefined;
  const metadata: ItemMetadata = { hdrezkaPath: raw.hdrezkaPath };
  const { posterPath, year, mediaType } = raw;
  if (isPath(posterPath) || (isWebUrl(posterPath) && /^https:/i.test(posterPath))) {
    metadata.posterPath = posterPath;
  }
  if (typeof year === "number" && Number.isInteger(year) && year >= 1000 && year <= 9999) {
    metadata.year = year;
  }
  if (typeof mediaType === "string" && ["film", "series", "cartoon", "anime"].includes(mediaType)) {
    metadata.mediaType = mediaType;
  }

  if (isRecord(raw.ratings)) {
    const ratings: ItemRatings = {};
    for (const key of ["hdrezka", "imdb", "kinopoisk"] as const) {
      const value = raw.ratings[key];
      if (typeof value === "number" && value >= 0 && value <= 10) ratings[key] = value;
    }
    if (Object.keys(ratings).length) metadata.ratings = ratings;
  }
  if (isRecord(raw.links)) {
    const links: ItemExternalLinks = {};
    for (const key of ["imdb", "kinopoisk"] as const) {
      const value = raw.links[key];
      if (isWebUrl(value)) links[key] = value;
    }
    if (Object.keys(links).length) metadata.links = links;
  }
  return metadata;
}

function parseResult(raw: unknown): HdrezkaLookupResult {
  if (isRecord(raw)) {
    if (raw.status === "not_found") return { status: "not_found" };
    if (raw.status === "error") return failure(typeof raw.error === "string" ? raw.error : "server_error");
    if (raw.status === "found") {
      const metadata = normalizeMetadata(raw.metadata);
      if (metadata) return { status: "found", metadata };
    }
  }
  return failure("invalid_response");
}

export async function lookupHdrezka(
  title: string,
  domain: string,
  options: LookupOptions = {},
): Promise<HdrezkaLookupResult> {
  const { signal, timeoutMs = 10_000 } = options;
  if (signal?.aborted) return failure("aborted");

  const controller = new AbortController();
  const abort = () => controller.abort("aborted");
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  signal?.addEventListener("abort", abort, { once: true });

  async function request(): Promise<HdrezkaLookupResult> {
    const params = new URLSearchParams({ title, domain });
    const response = await (options.fetchFn ?? fetch)("/api/hdrezka/lookup?" + params, {
      method: "GET", signal: controller.signal,
    });
    if (response.status !== 200) return failure("http_" + response.status);
    return parseResult(await response.json());
  }

  try {
    // Limit the entire operation, including body parsing and non-cooperative fetch implementations.
    const cancelled = new Promise<HdrezkaLookupResult>(resolve => {
      controller.signal.addEventListener("abort", () => resolve(failure(controller.signal.reason)), {
        once: true,
      });
    });
    return await Promise.race([request(), cancelled]);
  } catch (error) {
    return failure(error instanceof SyntaxError ? "invalid_json" : "network_error");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
