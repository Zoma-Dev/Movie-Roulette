import { afterEach, describe, expect, it, vi } from "vitest";
import { lookupHdrezka } from "../src/metadata/hdrezkaClient";

const title = "Дюна & фильм + 1";
const domain = "mirror.example";
const metadata = {
  hdrezkaPath: "/films/fiction/2259-interstellar-2014.html",
  posterPath: "https://static.hdrezka.ac/i/2022/12/8/ud59597a66844oc32v52s.jpeg",
  year: 2014,
  mediaType: "film",
  ratings: { hdrezka: 9.49, imdb: 8.7, kinopoisk: 8.68 },
  links: { imdb: "https://www.imdb.com/title/tt0816692/", kinopoisk: "https://www.kinopoisk.ru/film/258687/" },
};

function lookup(body: unknown) {
  return lookupHdrezka(title, domain, { fetchFn: async () => Response.json(body) });
}

afterEach(() => vi.useRealTimers());

describe("lookupHdrezka", () => {
  it("encodes the title and mirror, returning the full metadata contract", async () => {
    const body = { status: "found", metadata };
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json(body));
    expect(await lookupHdrezka(title, domain, { fetchFn })).toEqual(body);
    expect(fetchFn).toHaveBeenCalledWith(
      "/api/hdrezka/lookup?" + new URLSearchParams({ title, domain }),
      { method: "GET", signal: expect.any(AbortSignal) },
    );
  });

  it("accepts dots in a slug but rejects encoded parent segments", async () => {
    const body = { status: "found", metadata: { ...metadata, hdrezkaPath: "/films/wait...html" } };
    expect(await lookup(body)).toEqual(body);
    expect(await lookup({ status: "found", metadata: { hdrezkaPath: "/films/%2e%2e/test" } }))
      .toEqual({ status: "error", error: "invalid_response" });
  });

  it("retains a partial result and drops invalid optional values", async () => {
    const partial = { hdrezkaPath: "/films/test.html", posterPath: "/i/pic.jpg" };
    expect(await lookup({ status: "found", metadata: {
      ...partial, year: null, mediaType: "unknown", ratings: { imdb: 11 },
      links: { imdb: "javascript:alert(1)" }, extra: "ignore",
    } })).toEqual({ status: "found", metadata: partial });
  });

  it.each([{ status: "not_found" }, { status: "error", error: "access_denied" }])(
    "preserves $status", async body => expect(await lookup(body)).toEqual(body),
  );

  it.each([null, {}, { status: "unknown" }, { status: "found" },
    { status: "found", metadata: { hdrezkaPath: "//bad.example" } }])(
    "rejects malformed payload %j", async body => {
      expect(await lookup(body)).toEqual({ status: "error", error: "invalid_response" });
    },
  );

  it.each([400, 500, 204])("reports HTTP %i", async status => {
    const fetchFn = async () => new Response(null, { status });
    expect(await lookupHdrezka(title, domain, { fetchFn })).toEqual({
      status: "error", error: "http_" + status,
    });
  });

  it("handles broken JSON and rejected fetch without throwing", async () => {
    for (const fetchFn of [async () => new Response("{"), async () => { throw new Error("offline"); }]) {
      expect(await lookupHdrezka(title, domain, { fetchFn })).toMatchObject({ status: "error" });
    }
  });

  it("aborts after ten seconds even if fetch never settles", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const pending = lookupHdrezka(title, domain, { fetchFn });
    const signal = fetchFn.mock.calls[0]![1]!.signal!;
    await vi.advanceTimersByTimeAsync(9999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(await pending).toEqual({ status: "error", error: "timeout" });
  });

  it("honors external cancellation before and during fetch and clears the timer", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchFn = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const options = { signal: controller.signal, fetchFn, timeoutMs: 200 };
    const pending = lookupHdrezka(title, domain, options);
    controller.abort();
    expect(await pending).toEqual({ status: "error", error: "aborted" });
    expect(fetchFn.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    expect(await lookupHdrezka(title, domain, options)).toMatchObject({ status: "error" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
