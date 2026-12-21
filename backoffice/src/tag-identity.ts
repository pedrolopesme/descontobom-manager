// Validação dos campos de vitrine de uma tag (página /tags e /tags/<slug> do site). Sem dependências: testado direto no Node.
export const MAX_FEATURED_TAGS = 6;
export const MAX_RELATED = 6;
const HEX = /^#[0-9a-fA-F]{6}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type TagIdentity = {
  displayName: string | null;
  principal: 0 | 1;
  themeId: number | null;
  featuredRank: number | null;
  color: string | null;
  emoji: string | null;
  tagline: string | null;
  about: string | null;
  related: string[];
};

/** "achadinhos, Frete-Gratis ,, cupom" → ["achadinhos","frete-gratis","cupom"] (sem repetidos e sem a própria tag). */
export function parseRelated(value: string, self = ''): string[] {
  return [...new Set(value.split(/[,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean))].filter(s => s !== self);
}

export function parseTagIdentity(form: FormData, self = ''): { ok: true; value: TagIdentity } | { ok: false; error: string } {
  const get = (k: string) => String(form.get(k) || '').trim();
  const displayName = get('display_name'), color = get('color'), emoji = get('emoji'), tagline = get('tagline');
  const about = String(form.get('about') || '').replace(/\r\n/g, '\n').trim();
  const theme = get('theme_id'), featured = get('featured_rank');
  const related = parseRelated(String(form.get('related') || ''), self);
  // Destaque e tema só fazem sentido numa tag principal: marcar qualquer um deles a torna principal.
  const principal: 0 | 1 = form.get('principal') === '1' || !!featured || !!theme ? 1 : 0;
  if (displayName.length > 40) return { ok: false, error: 'O nome de exibição deve ter até 40 caracteres.' };
  if (color && !HEX.test(color)) return { ok: false, error: 'Cor inválida. Use o formato #RRGGBB.' };
  if ([...emoji].length > 2 || emoji.length > 8) return { ok: false, error: 'O selo deve ter só um emoji.' };
  if (tagline.length > 120) return { ok: false, error: 'O subtítulo deve ter até 120 caracteres.' };
  if (about.length > 1500) return { ok: false, error: 'O texto "Sobre a tag" deve ter até 1.500 caracteres.' };
  if (theme && !/^\d+$/.test(theme)) return { ok: false, error: 'Tema inválido.' };
  if (featured && !(/^\d+$/.test(featured) && Number(featured) >= 1 && Number(featured) <= MAX_FEATURED_TAGS)) return { ok: false, error: `O destaque deve ser uma posição de 1 a ${MAX_FEATURED_TAGS}.` };
  if (related.length > MAX_RELATED) return { ok: false, error: `Escolha até ${MAX_RELATED} tags relacionadas.` };
  if (related.some(s => !SLUG.test(s))) return { ok: false, error: 'Tags relacionadas: use os slugs separados por vírgula (ex.: frete-gratis, achadinhos).' };
  return {
    ok: true,
    value: {
      displayName: displayName || null, principal, themeId: theme ? Number(theme) : null, featuredRank: featured ? Number(featured) : null,
      color: color ? color.toUpperCase() : null, emoji: emoji || null, tagline: tagline || null, about: about || null, related,
    },
  };
}
