// Adaptadores de canal. Para acrescentar WhatsApp (ou outro), implemente ChannelAdapter e registre em `adapters`:
// o agendamento, a seleção de ofertas e o histórico não dependem do canal.
export type Offer = { product_id: string; publishing_id: number; slug: string; name: string; price: number; full_price: number; discount: number; picture: string; store_name: string };
export type SendResult = { ok: boolean; error?: string };
export interface ChannelAdapter {
  kind: string;
  label: string;
  credentialLabel: string;
  validateTarget(target: string): string | null;
  verify(credential: string): Promise<SendResult>;
  test(target: string, credential: string): Promise<SendResult>;
  send(target: string, credential: string, offer: Offer): Promise<SendResult>;
}

export const SITE = 'https://descontobom.com/promocao/';
const brl = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
// MarkdownV2 exige escapar todos estes caracteres fora das marcações que nós mesmos escrevemos.
export const mdEscape = (s: string) => s.replace(/[\\_*[\]()~`>#+\-=|{}.!]/g, '\\$&');

const headers: [string, string][] = [
  ['Achamos ', ' com um descontão imperdível! 🚀'], ['‼️', '‼️ Não perca! 🏃‍♂️💨'], ['B A R A T O❗️', '‼️ Garanta já! 💥'],
  ['', '‼️ Compre antes que acabe! ⏰'], ['📉 ', '‼️ Não fique de fora! ⚡'], ['‼️ ', ' está de cair o queixo‼️ Aproveite‼️ 🎉'],
  ['', '‼️ Garanta o seu! 🤑'], ['✅ ', '‼️ Economize agora! ⚡'], ['', '‼️ Oferta limitada! 📢'], ['🏃 CORREEEEEEE 🏃 ', '‼️ Aproveite! 🔥'],
  ['MAIS BARATO 🥰 ', ' com um super desconto! 🎁'], ['Promoção imperdível de ', '! 🏷️'], ['Desconto arrasador 👉 ', '! 💥'],
  ['🔥 ', ' com preço baixíssimo! 📉'], ['Oferta especial para ', '! 🎊'], ['PREÇÃO❗️ Descontão no ', '! 📢'], ['VOLTOU 😱 Oferta relâmpago de ', '! ⚡'],
  ['IMPERDÍVEL❗️ ', ' com mega promoção! 🎁'], ['💥 ', ' com preço arrasador! 📢'], ['🔥 INCRÍVEL❗️ ', ' com preço baixo! 💥'],
];

export function buildCaption(o: Offer, pick = Math.random()): string {
  const [pre, post] = headers[Math.floor(pick * headers.length) % headers.length];
  const name = o.name.replace(/\*/g, '').slice(0, 200);
  const lines = [`${mdEscape(pre)}*${mdEscape(name)}*${mdEscape(post)}`, ''];
  lines.push(`💰 Por *${mdEscape(brl(o.price))}* 🤩`);
  if (o.full_price > o.price) lines.push(`📉 De ~${mdEscape(brl(o.full_price))}~${o.discount > 0 ? ' · ' + mdEscape('-' + Math.round(o.discount * 100) + '%') : ''}`);
  if (o.store_name) lines.push(`🚀 Na *${mdEscape(o.store_name.replace(/\*/g, ''))}*`);
  lines.push('', `Confira a promoção em 👉 *${mdEscape(SITE + o.slug)}* 👈`, '', mdEscape('---'), mdEscape('descontobom.com - Os melhores descontos, sempre primeiro aqui.'));
  return lines.join('\n');
}

async function call(token: string, method: string, body: unknown): Promise<{ ok: boolean; description?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return await res.json<{ ok: boolean; description?: string }>();
  } catch (e) {
    return { ok: false, description: String((e as Error).message || e).split(token).join('***') };
  }
}

export const telegram: ChannelAdapter = {
  kind: 'telegram', label: 'Telegram', credentialLabel: 'Token do bot (BotFather)',
  validateTarget: t => /^(@[A-Za-z][A-Za-z0-9_]{4,31}|-?\d{5,20})$/.test(t) ? null : 'Informe @nome_do_canal ou o ID numérico do chat.',
  async verify(token) { const r = await call(token, 'getMe', {}); return { ok: !!r.ok, error: r.ok ? undefined : r.description || 'Token recusado pelo Telegram.' }; },
  async test(target, token) {
    const r = await call(token, 'sendMessage', { chat_id: target, text: '✅ Canal conectado ao DescontoBom Manager.' });
    return { ok: !!r.ok, error: r.ok ? undefined : r.description || 'Falha ao enviar.' };
  },
  async send(target, token, o) {
    const caption = buildCaption(o);
    const markup = { inline_keyboard: [[{ text: 'Pegar Oferta', url: SITE + o.slug }]] };
    let r = o.picture ? await call(token, 'sendPhoto', { chat_id: target, photo: o.picture, caption, parse_mode: 'MarkdownV2', reply_markup: markup }) : { ok: false };
    // Imagem inacessível ou recusada pelo Telegram: envia só o texto, para a oferta não ficar presa.
    if (!r.ok) r = await call(token, 'sendMessage', { chat_id: target, text: caption, parse_mode: 'MarkdownV2', reply_markup: markup });
    return { ok: !!r.ok, error: r.ok ? undefined : r.description || 'Falha ao enviar.' };
  },
};
export const adapters: Record<string, ChannelAdapter> = { telegram };
