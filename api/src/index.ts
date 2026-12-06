// API de configuração do DescontoBom Manager.
//
//   GET  /health                    -> sem autenticação
//   GET  /config                    -> { crawlers: [...], settings: {...} }
//   PUT  /config/crawlers/:name     -> { enabled?, urls?, call_interval_ms?, max_pages? }
//   PUT  /config/settings           -> { chave: "valor", ... }
//
// Todas as rotas /config exigem o cabeçalho x-api-key igual ao segredo API_KEY.

export interface Env {
  DB: D1Database;
  API_KEY: string;
}

type CrawlerRow = {
  name: string;
  enabled: number;
  urls: string;
  call_interval_ms: number;
  max_pages: number;
};

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const toCrawler = (r: CrawlerRow) => ({
  name: r.name,
  enabled: r.enabled === 1,
  urls: JSON.parse(r.urls) as string[],
  call_interval_ms: r.call_interval_ms,
  max_pages: r.max_pages,
});

// Comparação em tempo (quase) constante para não vazar o segredo por tempo de resposta.
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function isUrlList(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length <= 200 &&
    v.every((u) => {
      if (typeof u !== "string" || u.length > 2000) return false;
      try {
        const p = new URL(u);
        return p.protocol === "https:" || p.protocol === "http:";
      } catch {
        return false;
      }
    })
  );
}

async function readConfig(env: Env) {
  const [crawlers, settings] = await Promise.all([
    env.DB.prepare("SELECT name, enabled, urls, call_interval_ms, max_pages FROM crawlers ORDER BY name").all<CrawlerRow>(),
    env.DB.prepare("SELECT key, value FROM settings ORDER BY key").all<{ key: string; value: string }>(),
  ]);
  return {
    crawlers: crawlers.results.map(toCrawler),
    settings: Object.fromEntries(settings.results.map((s) => [s.key, s.value])),
  };
}

async function updateCrawler(env: Env, name: string, body: any): Promise<Response> {
  const current = await env.DB.prepare(
    "SELECT name, enabled, urls, call_interval_ms, max_pages FROM crawlers WHERE name = ?",
  )
    .bind(name)
    .first<CrawlerRow>();

  const next = {
    enabled: current ? current.enabled === 1 : true,
    urls: current ? (JSON.parse(current.urls) as string[]) : [],
    call_interval_ms: current?.call_interval_ms ?? 1000,
    max_pages: current?.max_pages ?? 10,
  };

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return json({ error: "enabled deve ser booleano" }, 400);
    next.enabled = body.enabled;
  }
  if (body.urls !== undefined) {
    if (!isUrlList(body.urls)) return json({ error: "urls deve ser uma lista de URLs http(s)" }, 400);
    next.urls = body.urls;
  }
  if (body.call_interval_ms !== undefined) {
    if (!Number.isInteger(body.call_interval_ms) || body.call_interval_ms < 0 || body.call_interval_ms > 60000)
      return json({ error: "call_interval_ms deve ser inteiro entre 0 e 60000" }, 400);
    next.call_interval_ms = body.call_interval_ms;
  }
  if (body.max_pages !== undefined) {
    if (!Number.isInteger(body.max_pages) || body.max_pages < 1 || body.max_pages > 100)
      return json({ error: "max_pages deve ser inteiro entre 1 e 100" }, 400);
    next.max_pages = body.max_pages;
  }

  await env.DB.prepare(
    `INSERT INTO crawlers (name, enabled, urls, call_interval_ms, max_pages, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(name) DO UPDATE SET enabled = excluded.enabled, urls = excluded.urls,
       call_interval_ms = excluded.call_interval_ms, max_pages = excluded.max_pages, updated_at = excluded.updated_at`,
  )
    .bind(name, next.enabled ? 1 : 0, JSON.stringify(next.urls), next.call_interval_ms, next.max_pages)
    .run();

  return json({ name, ...next });
}

async function updateSettings(env: Env, body: any): Promise<Response> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return json({ error: "corpo inválido" }, 400);
  const entries = Object.entries(body);
  if (entries.length === 0 || entries.length > 50) return json({ error: "envie de 1 a 50 chaves" }, 400);
  for (const [k, v] of entries) {
    if (!/^[a-z0-9_]{1,64}$/.test(k)) return json({ error: `chave inválida: ${k}` }, 400);
    if (typeof v !== "string" || v.length > 2000) return json({ error: `valor de ${k} deve ser texto (até 2000 caracteres)` }, 400);
  }
  await env.DB.batch(
    entries.map(([k, v]) =>
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).bind(k, v as string),
    ),
  );
  return json({ updated: entries.map(([k]) => k) });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/health") return json({ ok: true });

    if (!path.startsWith("/config")) return json({ error: "não encontrado" }, 404);

    const key = request.headers.get("x-api-key") ?? "";
    if (!env.API_KEY || !safeEqual(key, env.API_KEY)) return json({ error: "não autorizado" }, 401);

    try {
      if (path === "/config" && request.method === "GET") return json(await readConfig(env));

      const crawler = path.match(/^\/config\/crawlers\/([a-z0-9_-]{1,64})$/);
      if (crawler && request.method === "PUT") return await updateCrawler(env, crawler[1], await request.json());

      if (path === "/config/settings" && request.method === "PUT") return await updateSettings(env, await request.json());
    } catch (e) {
      if (e instanceof SyntaxError) return json({ error: "JSON inválido" }, 400);
      console.error(e);
      return json({ error: "erro interno" }, 500);
    }

    return json({ error: "método não permitido" }, 405);
  },
} satisfies ExportedHandler<Env>;
