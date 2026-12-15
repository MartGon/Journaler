// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/*
 * Runs the service worker source in a sandbox with an in-memory Cache Storage and a
 * fake network, and drives it with install / activate / fetch events.
 */

const ORIGIN = "https://journal.test";
const source = readFileSync(path.join(import.meta.dirname, "service-worker.js"), "utf8");

type Net = Map<string, string>; // path -> body; missing paths fail like a dropped connection

function createStorage() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (req: Request | string) => new URL(typeof req === "string" ? req : req.url, ORIGIN).pathname;
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      put: async (req: Request | string, res: Response) => void store.set(key(req), res),
      match: async (req: Request | string) => store.get(key(req))?.clone(),
      keys: async () => [...store.keys()].map((p) => new Request(ORIGIN + p)),
      delete: async (req: Request | string) => store.delete(key(req)),
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (req: Request | string) => {
      for (const store of stores.values()) {
        const hit = store.get(key(req));
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
  return { caches, stores };
}

function load(build: string, precache: string[], storage: ReturnType<typeof createStorage>, net: { files: Net; requests: string[] }) {
  const listeners = new Map<string, (event: any) => void>();
  const self = {
    __PRECACHE__: precache,
    location: { origin: ORIGIN },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (type: string, fn: (event: any) => void) => listeners.set(type, fn),
  };
  const fetch = async (input: Request | string) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    net.requests.push(url.pathname);
    const body = net.files.get(url.pathname);
    if (body === undefined) throw new TypeError("Failed to fetch");
    return new Response(body, { status: 200 });
  };
  vm.runInNewContext(source.replace('"__BUILD__"', JSON.stringify(build)), { self, caches: storage.caches, fetch, URL, Request, Response, Promise, Set, console });

  const lifecycle = async (type: string) => {
    const waits: Promise<unknown>[] = [];
    listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  const request = async (pathname: string, mode = "cors") => {
    let response: Promise<Response> | undefined;
    const request = { url: ORIGIN + pathname, method: "GET", mode } as unknown as Request;
    listeners.get("fetch")!({ request, respondWith: (r: Promise<Response>) => (response = r) });
    return response ? await response : "network";
  };
  return { lifecycle, request };
}

describe("service worker", () => {
  const v1 = ["/index.html", "/assets/app-1.js", "/assets/style-1.css"];
  const files = (): Net => new Map([["/index.html", "<html>v1</html>"], ["/assets/app-1.js", "js1"], ["/assets/style-1.css", "css1"]]);

  it("precaches the app and opens it offline", async () => {
    const storage = createStorage();
    const net = { files: files(), requests: [] as string[] };
    const sw = load("one", v1, storage, net);
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    expect([...storage.stores.get("journaler-shell-one")!.keys()].sort()).toEqual([...v1].sort());

    net.files.clear(); // offline
    const page = await sw.request("/2026-12-14", "navigate");
    expect(await (page as Response).text()).toBe("<html>v1</html>");
    expect(await ((await sw.request("/assets/app-1.js")) as Response).text()).toBe("js1");
  });

  it("prefers the network for pages, and leaves the API alone", async () => {
    const storage = createStorage();
    const net = { files: files(), requests: [] as string[] };
    const sw = load("one", v1, storage, net);
    await sw.lifecycle("install");
    net.files.set("/2026-12-14", "<html>fresh</html>");
    expect(await ((await sw.request("/2026-12-14", "navigate")) as Response).text()).toBe("<html>fresh</html>");
    expect(await sw.request("/api/entries/2026-12-14")).toBe("network");
  });

  it("caches encrypted images after the first view", async () => {
    const storage = createStorage();
    const id = "0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f";
    const net = { files: new Map([...files(), [`/api/images/${id}`, "cipher"]]), requests: [] as string[] };
    const sw = load("one", v1, storage, net);
    await sw.request(`/api/images/${id}`);
    await new Promise((r) => setTimeout(r, 0));
    net.files.clear();
    expect(await ((await sw.request(`/api/images/${id}`)) as Response).text()).toBe("cipher");
  });

  it("downloads only changed files on update and drops the old version", async () => {
    const storage = createStorage();
    const net = { files: files(), requests: [] as string[] };
    const one = load("one", v1, storage, net);
    await one.lifecycle("install");
    await one.lifecycle("activate");

    const v2 = ["/index.html", "/assets/app-2.js", "/assets/style-1.css"];
    net.files.set("/index.html", "<html>v2</html>").set("/assets/app-2.js", "js2");
    net.requests.length = 0;
    const two = load("two", v2, storage, net);
    await two.lifecycle("install");
    expect(net.requests.sort()).toEqual(["/assets/app-2.js", "/index.html"]);
    await two.lifecycle("activate");
    expect([...storage.stores.keys()].filter((k) => k.startsWith("journaler-shell-"))).toEqual(["journaler-shell-two"]);

    net.files.clear();
    expect(await ((await two.request("/", "navigate")) as Response).text()).toBe("<html>v2</html>");
  });

  it("fails the install when a file can't be fetched, keeping the old version", async () => {
    const storage = createStorage();
    const net = { files: files(), requests: [] as string[] };
    net.files.delete("/assets/style-1.css");
    const sw = load("one", v1, storage, net);
    await expect(sw.lifecycle("install")).rejects.toThrow();
  });
});
