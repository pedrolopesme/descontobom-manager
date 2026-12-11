import { adapters, type Offer } from './adapters';
import { decrypt } from './crypto';

export interface Env { DB: D1Database; CATALOG_DB: D1Database; SETTINGS_ENCRYPTION_KEY?: string }
export const TZ = 'America/Sao_Paulo';
// Tolerância para o cron atrasar: um horário ainda dispara até 10 minutos depois do previsto.
const GRACE_MIN = 10;

export type Filters = { categories?: string[]; tags?: string[]; stores?: number[]; minPrice?: number; maxPrice?: number; minDiscount?: number; sort?: 'recent' | 'discount' | 'price'; maxAgeHours?: number };
export type Schedule = { id: number; channel_id: number; name: string; days: string; times: string; mode: 'latest' | 'filtered'; filters: string; item_count: number; enabled: number };

export function localParts(now: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(now).map(x => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { dow, date: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}:${p.minute}` };
}
export const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const parseList = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);
export const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Horários (HH:MM) deste agendamento que devem disparar agora e ainda não dispararam. */
export function dueSlots(s: Pick<Schedule, 'days' | 'times'>, now: Date): string[] {
  const { dow, date, hhmm } = localParts(now);
  if (!parseList(s.days).map(Number).includes(dow)) return [];
  const cur = minutes(hhmm);
  return parseList(s.times).filter(t => validTime(t) && cur >= minutes(t) && cur - minutes(t) <= GRACE_MIN).map(t => `${date}T${t}`);
}

export function parseFilters(raw: string): Filters { try { const f = JSON.parse(raw); return f && typeof f === 'object' ? f : {}; } catch { return {}; } }

/** Monta a consulta do catálogo. Com tags, a consulta parte das tags (índice), como no site, para não varrer a tabela inteira. */
export function buildOfferQuery(mode: 'latest' | 'filtered', f: Filters, excluded: string[], limit: number, now = new Date()) {
  const where: string[] = ['pb.deleted_at IS NULL', 'p.deleted_at IS NULL', 'cl.product_id NOT IN (SELECT value FROM json_each(?))'];
  const driverBinds: unknown[] = [];
  const binds: unknown[] = [JSON.stringify(excluded)];
  let from = 'catalog_latest cl';
  if (mode === 'filtered') {
    if (f.tags?.length) { from = '(SELECT DISTINCT pt.product_id FROM product_tags pt JOIN tags t ON t.id=pt.tag_id WHERE t.deleted_at IS NULL AND t.slug IN (SELECT value FROM json_each(?))) f CROSS JOIN catalog_latest cl ON cl.product_id=f.product_id'; driverBinds.push(JSON.stringify(f.tags)); }
    if (f.categories?.length) { where.push('EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id=cl.product_id AND c.deleted_at IS NULL AND c.slug IN (SELECT value FROM json_each(?)))'); binds.push(JSON.stringify(f.categories)); }
    if (f.stores?.length) { where.push('cl.store_id IN (SELECT value FROM json_each(?))'); binds.push(JSON.stringify(f.stores)); }
    if (f.minPrice != null) { where.push('cl.price>=?'); binds.push(f.minPrice); }
    if (f.maxPrice != null) { where.push('cl.price<=?'); binds.push(f.maxPrice); }
    if (f.minDiscount != null) { where.push('cl.discount>=?'); binds.push(f.minDiscount / 100); }
  }
  if (f.maxAgeHours != null) { where.push("replace(cl.publish_on,'T',' ')>=?"); binds.push(new Date(now.getTime() - f.maxAgeHours * 3600_000).toISOString().slice(0, 19).replace('T', ' ')); }
  const sort = mode === 'filtered' ? f.sort : 'recent';
  const order = sort === 'discount' ? 'cl.discount DESC' : sort === 'price' ? 'cl.price ASC' : 'cl.publish_on DESC';
  const sql = `SELECT cl.product_id AS product_id,cl.publishing_id AS publishing_id,cl.slug AS slug,p.name AS name,p.discounted_price AS price,COALESCE(p.full_price,0) AS full_price,COALESCE(cl.discount,0) AS discount,COALESCE(p.picture,'') AS picture,COALESCE(s.name,'') AS store_name FROM ${from} JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id LEFT JOIN stores s ON s.id=cl.store_id WHERE ${where.join(' AND ')} ORDER BY ${order},cl.publishing_id DESC LIMIT ?`;
  return { sql, binds: [...driverBinds, ...binds, limit] };
}

/** Ofertas já enviadas ao canal (ou que falharam 2 vezes) não voltam a ser escolhidas. */
async function excludedProducts(env: Env, channelId: number): Promise<string[]> {
  const rows = await env.DB.prepare("SELECT product_id FROM send_log WHERE channel_id=? AND product_id IS NOT NULL GROUP BY product_id HAVING SUM(status='sent')>0 OR SUM(status='error')>=2 ORDER BY MAX(id) DESC LIMIT 1500").bind(channelId).all<{ product_id: string }>();
  return rows.results.map(r => r.product_id);
}
export async function pickOffers(env: Env, channelId: number, s: Pick<Schedule, 'mode' | 'filters' | 'item_count'>, now = new Date()): Promise<Offer[]> {
  const q = buildOfferQuery(s.mode, parseFilters(s.filters), await excludedProducts(env, channelId), s.item_count, now);
  return (await env.CATALOG_DB.prepare(q.sql).bind(...q.binds).all<Offer>()).results;
}

type ChannelRow = { id: number; kind: string; name: string; target: string; credential: string | null };
export async function credentialOf(env: Env, ch: ChannelRow) {
  if (!ch.credential) throw Error('Canal sem credencial');
  if (!env.SETTINGS_ENCRYPTION_KEY) throw Error('Chave de criptografia não configurada');
  return decrypt(ch.credential, env.SETTINGS_ENCRYPTION_KEY);
}

const log = (env: Env, scheduleId: number | null, channelId: number, o: Partial<Offer> | null, status: string, detail = '') =>
  env.DB.prepare('INSERT INTO send_log(schedule_id,channel_id,product_id,slug,name,status,detail,sent_at) VALUES(?,?,?,?,?,?,?,?)').bind(scheduleId, channelId, o?.product_id ?? null, o?.slug ?? null, o?.name?.slice(0, 200) ?? null, status, detail.slice(0, 300), new Date().toISOString()).run();

/** Envia as ofertas de um agendamento agora. Devolve quantas foram enviadas e uma mensagem resumida. */
export async function runSchedule(env: Env, s: Schedule, ch: ChannelRow, now = new Date()): Promise<{ sent: number; message: string }> {
  const adapter = adapters[ch.kind];
  if (!adapter) { await log(env, s.id, ch.id, null, 'error', `Canal "${ch.kind}" sem adaptador`); return { sent: 0, message: 'Tipo de canal não suportado.' }; }
  let token: string;
  try { token = await credentialOf(env, ch); } catch (e) { await log(env, s.id, ch.id, null, 'error', (e as Error).message); return { sent: 0, message: (e as Error).message }; }
  const offers = await pickOffers(env, ch.id, s, now);
  if (!offers.length) { await log(env, s.id, ch.id, null, 'skipped', 'Nenhuma oferta disponível com estes critérios'); return { sent: 0, message: 'Nenhuma oferta disponível com estes critérios.' }; }
  let sent = 0, last = '';
  for (const offer of offers) {
    const r = await adapter.send(ch.target, token, offer);
    await log(env, s.id, ch.id, offer, r.ok ? 'sent' : 'error', r.error || '');
    if (r.ok) sent++; else last = r.error || 'Falha ao enviar.';
  }
  return { sent, message: sent ? `${sent} oferta(s) enviada(s).` : last };
}

/** Chamado a cada minuto pelo cron: dispara os horários vencidos, uma única vez cada. */
export async function dispatch(env: Env, now = new Date()) {
  const rows = await env.DB.prepare('SELECT s.id,s.channel_id,s.name,s.days,s.times,s.mode,s.filters,s.item_count,s.enabled,c.kind,c.name AS channel_name,c.target,c.credential FROM send_schedules s JOIN channels c ON c.id=s.channel_id WHERE s.enabled=1 AND c.enabled=1').all<Schedule & { kind: string; channel_name: string; target: string; credential: string | null }>();
  for (const s of rows.results) {
    for (const slot of dueSlots(s, now)) {
      const claim = await env.DB.prepare('INSERT OR IGNORE INTO schedule_runs(schedule_id,slot,created_at) VALUES(?,?,?)').bind(s.id, slot, now.toISOString()).run();
      if (!claim.meta.changes) continue;
      try { await runSchedule(env, s, { id: s.channel_id, kind: s.kind, name: s.channel_name, target: s.target, credential: s.credential }, now); }
      catch (e) { console.error('Schedule failed', s.id, e); await log(env, s.id, s.channel_id, null, 'error', String((e as Error).message || e)).catch(() => {}); }
    }
  }
}

export async function cleanSendData(env: Env) {
  const cut = new Date(Date.now() - 90 * 86400_000).toISOString();
  await env.DB.batch([env.DB.prepare('DELETE FROM send_log WHERE sent_at<?').bind(cut), env.DB.prepare("DELETE FROM schedule_runs WHERE created_at<?").bind(new Date(Date.now() - 7 * 86400_000).toISOString())]);
}
