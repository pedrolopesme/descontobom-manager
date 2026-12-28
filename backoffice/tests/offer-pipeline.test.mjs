import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync } from 'node:crypto';
import {
  staticTags, mergeTags, priceLooksValid, matchStore, offerSlug, parseVisionProduct,
  fallbackDescriptionHtml, visionExtract, mirrorImage, firstDynamicImageUrl, prepareExtensionOffers,
  parseStructuredDetails, fetchStructuredDetails, shopeeItemId, shopeeAffiliateUrl,
  aliexpressProductId, aliexpressAffiliateUrl, extractAliExpressImage,
  amazonAffiliateUrl, awinAffiliateUrl, magaluAffiliateUrl, applyStaticAffiliate, jsonLdProductImage,
  jsonLdProductPrice, extractJsonLdProductPrice, reconcilePrice,
} from '../src/offer-pipeline.ts';

// Polyfill mínimo do HTMLRewriter (só existe no runtime real dos Workers, não em Node) — usado pelos extratores de
// imagem/JSON-LD do offer-pipeline.ts (extractAmazonImage, extractJsonLdProductImage, extractAliExpressImage).
// Cobre só os dois padrões de seletor que esse arquivo usa: tag solta ("img") e tag com um atributo exato
// ("script[type=\"application/ld+json\"]"); suficiente pros testes, não é um parser de HTML de verdade.
globalThis.HTMLRewriter = class {
  #rules = [];
  on(selector, handlers) { this.#rules.push({ selector, handlers }); return this; }
  transform(response) {
    const rules = this.#rules;
    return new Response(new ReadableStream({
      async start(controller) {
        const html = await response.text();
        for (const { selector, handlers } of rules) {
          const m = /^(\w+)(?:\[(\w[\w-]*)="([^"]*)"\])?$/.exec(selector.trim());
          if (!m) continue;
          const [, tag, attrName, attrValue] = m;
          const tagRe = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
          let match;
          while ((match = tagRe.exec(html))) {
            const attrs = {};
            const attrRe = /([\w-]+)\s*=\s*"([^"]*)"/g;
            let am; while ((am = attrRe.exec(match[1]))) attrs[am[1]] = am[2];
            if (attrName && attrs[attrName] !== attrValue) continue;
            if (handlers.element) handlers.element({ getAttribute: (n) => attrs[n] ?? null });
            if (handlers.text) {
              const closeIdx = html.indexOf(`</${tag}>`, tagRe.lastIndex);
              const content = closeIdx >= 0 ? html.slice(tagRe.lastIndex, closeIdx) : '';
              handlers.text({ text: content });
            }
          }
        }
        controller.close();
      },
    }));
  }
};

// ---- funções puras --------------------------------------------------------------------------------------------

test('tags estáticas por preço (igual a Tagging.static)', () => {
  assert.deepEqual(staticTags(100, 40), [{ name: '50 Porcento OFF', slug: '50-porcento-off' }]);
  assert.deepEqual(staticTags(0, 15), [{ name: 'Achadinhos', slug: 'achadinhos' }]);
  assert.deepEqual(staticTags(100, 90), []);
});

test('mescla tags sem repetir slug e com teto de 8', () => {
  const merged = mergeTags([{ name: 'A', slug: 'a' }], [{ name: 'A de novo', slug: 'a' }, { name: 'B', slug: 'b' }], Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, slug: `t${i}` })));
  assert.equal(merged.length, 8);
  assert.deepEqual(merged[0], { name: 'A', slug: 'a' });
  assert.equal(merged.filter(t => t.slug === 'a').length, 1);
});

test('preço suspeito: abaixo de R$1 ou desconto de 95% ou mais é rejeitado', () => {
  assert.equal(priceLooksValid(10, 0.99), false);
  assert.equal(priceLooksValid(100, 4), false);
  assert.equal(priceLooksValid(100, 5.01), true);
  assert.equal(priceLooksValid(0, 10), true);
});

test('casa a loja pelo domínio, inclusive variantes (mercadolivre.com.br x mercadolivre.com)', () => {
  const stores = [{ id: 1, name: 'Amazon', domain: 'amazon.com.br' }, { id: 2, name: 'Mercado Livre', domain: 'mercadolivre.com' }];
  assert.equal(matchStore(stores, 'www.amazon.com.br').id, 1);
  assert.equal(matchStore(stores, 'produto.mercadolivre.com.br').id, 2);
  assert.equal(matchStore(stores, 'outraloja.com'), null);
});

test('slug da oferta é determinístico pelo nome e loja (mesmo produto reaproveita o registro)', () => {
  const a = offerSlug('Fritadeira Elétrica 5L', 'Amazon'), b = offerSlug('Fritadeira Elétrica 5L', 'Amazon'), c = offerSlug('Fritadeira Elétrica 5L', 'Kabum');
  assert.deepEqual(a, b);
  assert.notEqual(a.id, c.id);
  assert.match(a.slug, /^fritadeira-eletrica-5l-[0-9a-f]+$/);
});

test('interpreta o JSON do modelo de visão e recusa página sem produto ou sem preço', () => {
  assert.equal(parseVisionProduct(null), null);
  assert.equal(parseVisionProduct({ is_product_page: false, page_issues: 'captcha' }), null);
  assert.equal(parseVisionProduct({ is_product_page: true, name: 'X' }), null); // sem preço
  const p = parseVisionProduct({ is_product_page: true, name: ' Produto X ', price_current: 50, price_original: 100, rating: 4.5, rating_count: 12, coupon: { required: true, code: 'ABC10', description: '10% OFF' }, tags: ['Casa', 'a', 'x'.repeat(40)] });
  assert.equal(p.name, 'Produto X');
  assert.equal(p.priceCurrent, 50); assert.equal(p.priceOriginal, 100);
  assert.equal(p.coupon, 'Cupom ABC10: 10% OFF');
  assert.deepEqual(p.tags, [{ name: 'Casa', slug: 'casa' }]);
});

test('parseVisionProduct: preço declarado no JSON-LD supre e corrige a leitura do print (regressão: KaBuM no Firefox Android captura tudo em volta mas deixa os valores em branco)', () => {
  // print sem preço nenhum: antes o item falhava inteiro; agora publica com o preço que a loja declara
  const semPreco = parseVisionProduct({ is_product_page: true, name: 'SSD Kingston NV3 1TB' }, 1149.99);
  assert.equal(semPreco.priceCurrent, 1149.99);
  assert.equal(semPreco.priceOriginal, 1149.99); // sem "de", nada de desconto inventado
  assert.equal(parseVisionProduct({ is_product_page: true, name: 'X' }, null), null); // sem print e sem JSON-LD segue falhando

  // print com o preço de outra seção (total de um combo): fica com o declarado e descarta o "de" que veio junto
  const combo = parseVisionProduct({ is_product_page: true, name: 'SSD', price_current: 3479.96, price_original: 4494.78 }, 1149.99);
  assert.equal(combo.priceCurrent, 1149.99);
  assert.equal(combo.priceOriginal, 1149.99);

  // leitura próxima do declarado (preço à vista/PIX em destaque): vale a do print, com o "de" dela
  const pix = parseVisionProduct({ is_product_page: true, name: 'SSD', price_current: 1149.99, price_original: 1470.58 }, 1470.58);
  assert.equal(pix.priceCurrent, 1149.99);
  assert.equal(pix.priceOriginal, 1470.58);
});

test('descrição: usa o HTML do Editor de IA com o cupom em destaque, ou embrulha a original em parágrafos', () => {
  assert.equal(fallbackDescriptionHtml('qualquer coisa', 'Nome', '<p>gerado pela IA</p>', 'Cupom ABC'), '<p>gerado pela IA</p><p><strong>Cupom ABC</strong></p>');
  assert.equal(fallbackDescriptionHtml('Primeiro parágrafo.\n\nSegundo parágrafo.', 'Nome', '', ''), '<p>Primeiro parágrafo.</p><p>Segundo parágrafo.</p>');
  assert.equal(fallbackDescriptionHtml('', 'Nome do Produto', '', ''), '<p>Nome do Produto</p>');
});

test('firstDynamicImageUrl: primeira chave do JSON de data-a-dynamic-image da Amazon', () => {
  const real = '{"https://m.media-amazon.com/images/I/61WEmg4XpBL._AC_SX342_.jpg":[342,342],"https://m.media-amazon.com/images/I/61WEmg4XpBL._AC_SX679_.jpg":[679,679]}';
  assert.equal(firstDynamicImageUrl(real), 'https://m.media-amazon.com/images/I/61WEmg4XpBL._AC_SX342_.jpg');
  assert.equal(firstDynamicImageUrl('{}'), null);
  assert.equal(firstDynamicImageUrl('não é json'), null);
  assert.equal(firstDynamicImageUrl('[1,2,3]'), null);
});

test('shopeeItemId: extrai o itemId do link longo (…-i.<shopId>.<itemId>) de produto', () => {
  const real = 'https://shopee.com.br/Kit-2-Mesas-de-Cabeceira-Max-com-Nicho-Porta-Celular-e-P%C3%A9s-Retr%C3%B4-em-PVC-i.1528075683.23398444154?extraParams=%7B%7D';
  assert.equal(shopeeItemId(real), '23398444154');
  assert.equal(shopeeItemId('https://shopee.com.br/product/123456/789012'), '789012');
  assert.equal(shopeeItemId('https://s.shopee.com.br/2qXAN5iwCd'), null); // link curto: precisa resolver o redirecionamento
});

test('shopeeAffiliateUrl: assina a chamada à API de afiliados e devolve o offerLink, ou null sem link de outro afiliado', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const url = 'https://shopee.com.br/produto-i.111.23398444154';

  globalThis.fetch = async (endpoint, init) => {
    assert.equal(String(endpoint), 'https://open-api.affiliate.shopee.com.br/graphql');
    assert.match(init.headers.Authorization, /^SHA256 Credential=minha-chave, Signature=[0-9a-f]{64}, Timestamp=\d+$/);
    const body = JSON.parse(init.body);
    assert.match(body.query, /productOfferV2\(itemId:23398444154\)/);
    return Response.json({ data: { productOfferV2: { nodes: [{ offerLink: 'https://s.shopee.com.br/2qXAN5iwCd' }] } } });
  };
  assert.equal(await shopeeAffiliateUrl(url, 'minha-chave', 'meu-segredo'), 'https://s.shopee.com.br/2qXAN5iwCd');

  globalThis.fetch = async () => Response.json({ data: { productOfferV2: { nodes: [{ offerLink: '' }] } } });
  assert.equal(await shopeeAffiliateUrl(url, 'minha-chave', 'meu-segredo'), null); // API não devolveu offerLink da nossa conta

  globalThis.fetch = async () => new Response('', { status: 500 });
  assert.equal(await shopeeAffiliateUrl(url, 'minha-chave', 'meu-segredo'), null);

  globalThis.fetch = async (endpoint) => { throw new Error('fetch inesperado: ' + endpoint); }; // sem id extraível: nem chama a API
  assert.equal(await shopeeAffiliateUrl('https://s.shopee.com.br/semid', 'minha-chave', 'meu-segredo'), null);
});

test('aliexpressProductId: extrai o id numérico antes de .html', () => {
  assert.equal(aliexpressProductId('https://pt.aliexpress.com/item/1005010528743939.html?gatewayAdapt=glo2bra'), '1005010528743939');
  assert.equal(aliexpressProductId('https://pt.aliexpress.com/item/123.html'), null); // menos de 10 dígitos: não é um id de produto
  assert.equal(aliexpressProductId('https://a.aliexpress.com/_mBtGq3x'), null); // link curto: sem id na URL
});

test('aliexpressAffiliateUrl: assina com HMAC-SHA256 (hex maiúsculo) e devolve o promotion_link; repete em ApiCallLimit', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const url = 'https://pt.aliexpress.com/item/1005010528743939.html?gatewayAdapt=glo2bra';
  const noWait = async () => {};

  let lastForm;
  globalThis.fetch = async (endpoint, init) => {
    assert.equal(String(endpoint), 'https://api-sg.aliexpress.com/sync');
    lastForm = Object.fromEntries(new URLSearchParams(init.body));
    assert.equal(lastForm.product_ids, '1005010528743939');
    assert.equal(lastForm.method, 'aliexpress.affiliate.productdetail.get');
    assert.equal(lastForm.tracking_id, 'minha-trilha');
    assert.match(lastForm.sign, /^[0-9A-F]{64}$/); // HMAC-SHA256 em hex maiúsculo, como AliExpressApi.kt::hmacSha256
    return new Response(JSON.stringify({ aliexpress_affiliate_productdetail_get_response: { resp_result: { result: { products: { product: [{ promotion_link: 'https://s.click.aliexpress.com/s/pyFri10M6ltAv61YZY9TfrxiDa' }] } } } } }));
  };
  assert.equal(await aliexpressAffiliateUrl(url, 'minha-chave', 'meu-segredo', 'minha-trilha', undefined, noWait), 'https://s.click.aliexpress.com/s/pyFri10M6ltAv61YZY9TfrxiDa');

  // limite de chamadas (ApiCallLimit em HTTP 200): repete até dar certo, sem esperar de verdade no teste
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    if (attempts < 3) return Response.json({ error_response: { code: 'ApiCallLimit' } });
    return Response.json({ aliexpress_affiliate_productdetail_get_response: { resp_result: { result: { products: { product: [{ promotion_link: 'https://s.click.aliexpress.com/ok' }] } } } } });
  };
  assert.equal(await aliexpressAffiliateUrl(url, 'minha-chave', 'meu-segredo', 'minha-trilha', undefined, noWait), 'https://s.click.aliexpress.com/ok');
  assert.equal(attempts, 3); // a chamada inicial + as duas tentativas de AliExpressRetry.kt (2s, 4s)

  // limite persiste nas duas tentativas: desiste (sem bloquear a oferta; quem chama cai de volta pra URL original)
  globalThis.fetch = async () => Response.json({ error_response: { code: 'ApiCallLimit' } });
  assert.equal(await aliexpressAffiliateUrl(url, 'minha-chave', 'meu-segredo', 'minha-trilha', undefined, noWait), null);

  // sem promotion_link na resposta
  globalThis.fetch = async () => Response.json({ aliexpress_affiliate_productdetail_get_response: { resp_result: { result: { products: { product: [{ promotion_link: '' }] } } } } });
  assert.equal(await aliexpressAffiliateUrl(url, 'minha-chave', 'meu-segredo'), null);

  // sem id extraível na URL: nem chama a API
  globalThis.fetch = async (endpoint) => { throw new Error('fetch inesperado: ' + endpoint); };
  assert.equal(await aliexpressAffiliateUrl('https://a.aliexpress.com/_mBtGq3x', 'minha-chave', 'meu-segredo'), null);
});

test('amazonAffiliateUrl: canoniza pro ASIN em /dp/ antes de acrescentar ?tag= (equivalente a sanitize + Affiliate.apply)', () => {
  assert.equal(
    amazonAffiliateUrl('https://www.amazon.com.br/Last-Us-Part-Remastered/dp/B0CP689L59/?ref=dlx_deals&pf_rd_p=abc', 'descontobom06-20'),
    'https://www.amazon.com.br/dp/B0CP689L59?tag=descontobom06-20',
  );
  assert.equal(amazonAffiliateUrl('https://www.amazon.com.br/gp/product/B0HCWX9FZX', 'descontobom06-20'), 'https://www.amazon.com.br/dp/B0HCWX9FZX?tag=descontobom06-20');
  assert.equal(amazonAffiliateUrl('https://www.amazon.com.br/x', ''), 'https://www.amazon.com.br/x'); // sem tag configurada: mantém como está
  assert.equal(amazonAffiliateUrl('https://www.amazon.com.br/x?ja=tem', 'tag'), 'https://www.amazon.com.br/x?ja=tem&tag=tag'); // sem ASIN reconhecível: usa & em vez de ? pra não gerar "??"
});

test('awinAffiliateUrl: embrulha no cread.php da Awin pros merchants cadastrados (KaBuM, C&A), senão mantém a URL', () => {
  assert.equal(
    awinAffiliateUrl('https://www.kabum.com.br/produto/123', 'www.kabum.com.br', '1705131'),
    'https://www.awin1.com/cread.php?awinmid=17729&awinaffid=1705131&ued=' + encodeURIComponent('https://www.kabum.com.br/produto/123'),
  );
  assert.equal(awinAffiliateUrl('https://www.cea.com.br/produto/9', 'www.cea.com.br', '1705131').includes('awinmid=17648'), true);
  assert.equal(awinAffiliateUrl('https://www.lojaqualquer.com.br/x', 'www.lojaqualquer.com.br', '1705131'), 'https://www.lojaqualquer.com.br/x'); // loja fora da rede Awin
  assert.equal(awinAffiliateUrl('https://www.kabum.com.br/produto/123', 'www.kabum.com.br', ''), 'https://www.kabum.com.br/produto/123'); // sem publisher id
});

test('magaluAffiliateUrl: igual ao "web_affiliate_url" do gerador oficial e ao Affiliate.magalu() do Android (partner_id/promoter_id/utm_*, troca o promoter de outro divulgador, idempotente)', () => {
  assert.equal(
    magaluAffiliateUrl(
      'https://www.magazineluiza.com.br/smartphone-samsung-galaxy-s24/p/238478200/te/s245/?utm_source=x&seller_id=abc',
      new Map([['magalu_utm_source', 'instagram'], ['magalu_utm_medium', 'stories'], ['magalu_utm_campaign', 'divulgacao_influencer']]),
    ),
    'https://www.magazineluiza.com.br/smartphone-samsung-galaxy-s24/p/238478200/te/s245/?seller_id=abc&partner_id=3440&promoter_id=5026011&utm_campaign=divulgacao_influencer&utm_source=instagram&utm_medium=stories',
  );
  assert.equal(
    magaluAffiliateUrl('https://www.magazineluiza.com.br/tv/p/abc123/ev/', new Map()),
    'https://www.magazineluiza.com.br/tv/p/abc123/ev/?partner_id=3440&promoter_id=5026011&utm_campaign=ofertas&utm_source=descontobom&utm_medium=site',
  );
  const once = magaluAffiliateUrl('https://www.magazineluiza.com.br/x/p/1/ab/?promoter_id=999&partner_id=1', new Map());
  assert.equal(once, magaluAffiliateUrl(once, new Map()));
  assert.ok(once.includes('promoter_id=5026011') && !once.includes('promoter_id=999'));
});

test('applyStaticAffiliate: despacha Magalu, Amazon e Awin pelo host real da página (Affiliate.apply)', () => {
  const settings = new Map();
  assert.equal(applyStaticAffiliate('https://www.amazon.com.br/dp/B0CP689L59', 'www.amazon.com.br', settings), 'https://www.amazon.com.br/dp/B0CP689L59?tag=descontobom06-20');
  assert.ok(applyStaticAffiliate('https://www.kabum.com.br/produto/1', 'www.kabum.com.br', settings).startsWith('https://www.awin1.com/cread.php'));
  assert.equal(applyStaticAffiliate('https://www.outraloja.com.br/x', 'www.outraloja.com.br', settings), 'https://www.outraloja.com.br/x'); // loja sem regra: inalterada
  assert.equal(
    applyStaticAffiliate('https://www.magazineluiza.com.br/tv/p/abc123/ev/', 'www.magazineluiza.com.br', settings),
    'https://www.magazineluiza.com.br/tv/p/abc123/ev/?partner_id=3440&promoter_id=5026011&utm_campaign=ofertas&utm_source=descontobom&utm_medium=site',
  );
});

test('parseStructuredDetails: filtro anti-alucinação (só aceita valor/texto que apareça literalmente na fonte, igual Editor.kt::parseStructured)', () => {
  const product = { name: 'Fritadeira Elétrica X', description: 'Fritadeira sem óleo, compacta e fácil de limpar.', coupon: 'Cupom FRITA10: 10% OFF com o código FRITA10' };
  assert.equal(parseStructuredDetails(null, product), null);
  assert.equal(parseStructuredDetails({ technical_specs: [] }, product), null); // falta selling_points/usage_steps

  const valid = parseStructuredDetails({
    technical_specs: [
      { label: 'Tipo', value: 'sem óleo' },
      { label: 'Título', value: 'Fritadeira Elétrica X' }, // rejeitado: label "título" não vira item de ficha técnica
      { label: 'Cor', value: 'inventado e não presente no texto' }, // rejeitado: não aparece literalmente na fonte
    ],
    selling_points: [{ title: 'Fácil de limpar', description: 'Praticidade no dia a dia' }],
    usage_steps: [
      { text: '10% OFF com o código FRITA10', coupon_code: 'FRITA10' },
      { text: 'desconto inventado', coupon_code: 'X' }, // rejeitado: texto não está nas condições extraídas
      { text: '10% OFF com o código FRITA10', coupon_code: 'código inválido com espaço' }, // rejeitado: formato do código
    ],
  }, product);
  assert.deepEqual(valid.technicalSpecs, [{ label: 'Tipo', value: 'sem óleo' }]);
  assert.deepEqual(valid.sellingPoints, [{ title: 'Fácil de limpar', description: 'Praticidade no dia a dia' }]);
  assert.deepEqual(valid.usageSteps, [{ text: '10% OFF com o código FRITA10', couponCode: 'FRITA10' }]);
});

test('jsonLdProductImage: acha a imagem no JSON-LD schema.org/Product (igual ProductExtractor.kt::picture, regressão: Natura tinha og:image do logo, não do produto)', () => {
  assert.equal(jsonLdProductImage(null), null);
  assert.equal(jsonLdProductImage({ '@type': 'WebSite' }), null); // tipo errado, mesmo com campo image
  assert.equal(jsonLdProductImage({ '@type': 'Product' }), null); // sem campo image
  // caso real: Natura manda "image" como array de strings (schema.org aceita os dois formatos)
  assert.equal(
    jsonLdProductImage({ '@type': 'Product', name: 'Kit Desodorante', image: ['https://production.na01.natura.com/foto.jpg', 'https://production.na01.natura.com/foto2.jpg'] }),
    'https://production.na01.natura.com/foto.jpg',
  );
  assert.equal(jsonLdProductImage({ '@type': 'Product', image: 'https://cdn.loja.example/foto.jpg' }), 'https://cdn.loja.example/foto.jpg'); // image como string única
  assert.equal(jsonLdProductImage({ '@type': ['Product', 'Thing'], image: 'https://cdn.loja.example/foto.jpg' }), 'https://cdn.loja.example/foto.jpg'); // @type como array de tipos
  assert.equal(jsonLdProductImage({ '@type': 'Product', image: 'ftp://nao-e-http/foto.jpg' }), null); // não é http(s)
  // @graph: vários sites (ex.: plugins de SEO no WordPress) agrupam todo o JSON-LD da página num só bloco
  assert.equal(
    jsonLdProductImage({ '@graph': [{ '@type': 'WebSite' }, { '@type': 'Product', image: 'https://cdn.loja.example/no-grafo.jpg' }] }),
    'https://cdn.loja.example/no-grafo.jpg',
  );
});

test('extractAliExpressImage: acha a foto no carrossel principal (regressão: publicação 2000037681, og:image é o logo genérico pra todo produto)', async () => {
  assert.equal(await extractAliExpressImage('<img class="thumbImage--abc" src="https://ae.example/thumb.jpg">'), null); // thumbnail, não o carrossel principal
  assert.equal(await extractAliExpressImage('<img class="aec-image" src="https://ae.example/sem-mainimage.jpg">'), null); // sem a classe mainImage
  assert.equal(
    await extractAliExpressImage('<div class="swiper-slide"><img class="aec-image mainImage--c5g3ygxE" src="https://ae-pic-a1.aliexpress-media.com/kf/real.jpg"></div><img class="aec-image mainImage--c5g3ygxE" src="https://ae-pic-a1.aliexpress-media.com/kf/outra-foto.jpg">'),
    'https://ae-pic-a1.aliexpress-media.com/kf/real.jpg', // pega a primeira ocorrência (primeiro slide do carrossel)
  );
});

test('jsonLdProductPrice: lê offers.price do JSON-LD schema.org/Product (número, texto, lista de ofertas e @graph)', () => {
  assert.equal(jsonLdProductPrice(null), null);
  assert.equal(jsonLdProductPrice({ '@type': 'WebSite', offers: { price: 10 } }), null); // tipo errado
  assert.equal(jsonLdProductPrice({ '@type': 'Product' }), null); // sem offers
  assert.equal(jsonLdProductPrice({ '@type': 'Product', offers: { '@type': 'Offer', price: 1149.99 } }), 1149.99);
  assert.equal(jsonLdProductPrice({ '@type': 'Product', offers: { price: '1149.99' } }), 1149.99); // preço como texto
  assert.equal(jsonLdProductPrice({ '@type': 'Product', offers: { price: '1149,99' } }), 1149.99); // vírgula decimal
  assert.equal(jsonLdProductPrice({ '@type': 'Product', offers: { price: 0 } }), null); // preço zerado não serve
  assert.equal(jsonLdProductPrice({ '@type': ['Product', 'Thing'], offers: [{ price: 0 }, { price: 99.9 }] }), 99.9); // lista de ofertas
  assert.equal(jsonLdProductPrice({ '@graph': [{ '@type': 'WebSite' }, { '@type': 'Product', offers: { price: 42 } }] }), 42);
});

test('extractJsonLdProductPrice: pega o preço declarado pela loja no HTML da página', async () => {
  const html = '<script type="application/ld+json">{"@type":"Product","name":"SSD","offers":{"@type":"Offer","priceCurrency":"BRL","price":1149.99}}</script>';
  assert.equal(await extractJsonLdProductPrice(html), 1149.99);
  assert.equal(await extractJsonLdProductPrice('<script type="application/ld+json">{quebrado</script>'), null); // JSON inválido não derruba
  assert.equal(await extractJsonLdProductPrice('<p>sem json-ld</p>'), null);
});

test('reconcilePrice: descarta leitura de preço que destoa do declarado pela loja (regressões em produção: fila 70, KaBuM publicou R$ 3.479,96 — total de um combo — no lugar de R$ 1.149,99; fila 88, LG publicou R$ 13.744,83 — total parcelado — no lugar de R$ 11.577,89)', () => {
  assert.equal(reconcilePrice(3479.96, 1149.99), 1149.99); // 3x o declarado: total de um combo
  assert.equal(reconcilePrice(13744.83, 11577.89), 11577.89); // 19% acima: total parcelado, não é desconto
  assert.equal(reconcilePrice(1149.99, 1149.99), 1149.99);
  assert.equal(reconcilePrice(10999, 11577.89), 10999); // à vista/PIX 5% abaixo do declarado: leitura vale
  assert.equal(reconcilePrice(812, 1149.99), 812); // 30% abaixo (limite): ainda é desconto plausível
  assert.equal(reconcilePrice(800, 1149.99), 1149.99); // além dos 30%: leitura de outro número da tela
  assert.equal(reconcilePrice(1160, 1149.99), 1160); // até 2% acima cabe (arredondamento, taxa)
  assert.equal(reconcilePrice(1200, 1149.99), 1149.99); // acima disso não existe desconto que justifique
  assert.equal(reconcilePrice(3479.96, null), 3479.96); // sem JSON-LD na página, nada a conferir
});

test('fetchStructuredDetails: repete uma vez em caso de falha de rede/HTTP, e tolera o modelo escapar do wrapper "response" (regressões: 2000037399 Netshoes e 2000037454 Magalu/projetor)', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const product = { name: 'Produto X', description: 'Tela de 6 polegadas e bateria de longa duração.', coupon: '' };

  let attempts = 0;
  globalThis.fetch = async () => { attempts++; if (attempts === 1) return new Response('', { status: 429 }); return Response.json({ choices: [{ message: { content: '{"response":{"technical_specs":[{"label":"Tela","value":"6 polegadas"}],"selling_points":[],"usage_steps":[]}}' } }] }); };
  const recovered = await fetchStructuredDetails('key', 'model', product, 'instruções');
  assert.equal(attempts, 2);
  assert.deepEqual(recovered.technicalSpecs, [{ label: 'Tela', value: '6 polegadas' }]);

  attempts = 0;
  globalThis.fetch = async () => { attempts++; return new Response('', { status: 429 }); };
  assert.equal(await fetchStructuredDetails('key', 'model', product, 'instruções'), null);
  assert.equal(attempts, 2); // repete uma vez, não mais

  // resposta HTTP 200 mas sem o wrapper "response" combinado (o modelo às vezes ignora essa parte do formato,
  // regressão: publicação 2000037399 — reprocessado manualmente com o mesmo produto, extraiu normal na 2ª tentativa)
  attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    if (attempts === 1) return Response.json({ choices: [{ message: { content: '{"technical_specs":[{"label":"Tela","value":"6 polegadas"}]}' } }] }); // sem o wrapper "response"
    return Response.json({ choices: [{ message: { content: '{"response":{"technical_specs":[{"label":"Tela","value":"6 polegadas"}],"selling_points":[],"usage_steps":[]}}' } }] });
  };
  const recoveredFromBadShape = await fetchStructuredDetails('key', 'model', product, 'instruções');
  assert.equal(attempts, 2);
  assert.deepEqual(recoveredFromBadShape.technicalSpecs, [{ label: 'Tela', value: '6 polegadas' }]);

  // Wrapper "response" só parcial: alguns campos escapam pra fora dele, não todos (regressão: publicação 2000037454,
  // Magalu/projetor — reproduzia de forma consistente pra esse produto, as duas tentativas erravam do mesmo jeito,
  // então não dava pra confiar só no retry; acha certo já na 1ª tentativa, sem gastar a 2ª à toa).
  attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    return Response.json({ choices: [{ message: { content: '{"response":{"technical_specs":[{"label":"Tela","value":"6 polegadas"}]},"selling_points":[{"title":"Durável","description":"Bateria de longa duração"}],"usage_steps":[]}' } }] });
  };
  const recoveredFromPartialEscape = await fetchStructuredDetails('key', 'model', product, 'instruções');
  assert.equal(attempts, 1);
  assert.deepEqual(recoveredFromPartialEscape.technicalSpecs, [{ label: 'Tela', value: '6 polegadas' }]);
  assert.deepEqual(recoveredFromPartialEscape.sellingPoints, [{ title: 'Durável', description: 'Bateria de longa duração' }]);
});

// ---- visionExtract (mocka só a chamada ao OpenRouter) ----------------------------------------------------------

test('visionExtract interpreta a resposta do modelo e repassa erros de rede/formato', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.messages[0].content[1].image_url.url, 'data:image/png;base64,AAA');
    return Response.json({ choices: [{ message: { content: '{"is_product_page":true,"name":"Produto","price_current":42}' } }] });
  };
  const { product, error } = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.equal(error, undefined);
  assert.equal(product.name, 'Produto'); assert.equal(product.priceCurrent, 42);

  globalThis.fetch = async () => new Response('', { status: 429 });
  const failed = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.equal(failed.product, null); assert.match(failed.error, /limite de requisições|HTTP 429/);

  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"is_product_page":false,"page_issues":"login necessário"}' } }] });
  const noProduct = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.equal(noProduct.product, null); assert.equal(noProduct.error, 'login necessário');
});

test('visionExtract tenta novamente JSON inválido e informa truncamento persistente', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls++;
    if (calls === 1) return Response.json({ choices: [{ message: { content: '{"name":"Produto "azul"}' } }] });
    assert.equal(body.max_tokens, 4000);
    assert.match(body.messages[0].content[0].text, /JSON estava inválido/);
    return Response.json({ choices: [{ message: { content: '{"name":"Produto azul","price_current":42}' } }] });
  };
  const recovered = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.equal(recovered.product.name, 'Produto azul');
  assert.equal(calls, 2);
  calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"name":' } }] }); };
  const failed = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.match(failed.error, /interrompida por limite de tamanho/);
  assert.equal(calls, 2);
});

test('visionExtract recupera campos completos de resposta truncada sem aceitar nome ou preço parcial', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"is_product_page":true,"name":"Cola Pritt","price_current":19.9,"coupon":{"required":false},"description":"texto interrompido' } }] });
  const recovered = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.equal(recovered.product.name, 'Cola Pritt');
  assert.equal(recovered.product.priceCurrent, 19.9);
  assert.equal(recovered.product.description, '');
  globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"is_product_page":true,"name":"Cola Pritt","price_current":1' } }] });
  const failed = await visionExtract('data:image/png;base64,AAA', 'key', 'model');
  assert.equal(failed.product, null);
});

// ---- mirrorImage (JWT real do Firebase + upload) ---------------------------------------------------------------

test('mirrorImage baixa a imagem, assina o JWT e sobe pro Firebase', async (t) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = JSON.stringify({ client_email: 'spider@example.iam.gserviceaccount.com', private_key: pem });
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url) === 'https://img.example/foto.png') return new Response(png, { status: 200 });
    if (String(url) === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'tok-123' });
    if (String(url).startsWith('https://storage.googleapis.com/upload/storage/v1/b/meu-bucket/o')) return new Response('{}', { status: 200 });
    throw new Error('fetch inesperado: ' + url);
  };
  const url = await mirrorImage('https://img.example/foto.png', { account, bucket: 'meu-bucket' });
  assert.match(url, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/meu-bucket\/o\/extensao-chrome%2F/);
  assert.deepEqual(calls, ['https://img.example/foto.png', 'https://oauth2.googleapis.com/token', calls[2]]);

  globalThis.fetch = async () => new Response('', { status: 404 });
  assert.equal(await mirrorImage('https://img.example/sumiu.png', { account, bucket: 'meu-bucket' }), null);


  // falha transitória na primeira tentativa (ex.: a CDN da loja caiu por um instante): recupera na segunda
  let attempts = 0;
  globalThis.fetch = async (u) => {
    if (String(u) === 'https://img.example/foto.png') { attempts++; return attempts === 1 ? new Response('', { status: 503 }) : new Response(png, { status: 200 }); }
    if (String(u) === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'tok-123' });
    if (String(u).startsWith('https://storage.googleapis.com/upload/storage/v1/b/meu-bucket/o')) return new Response('{}', { status: 200 });
    throw new Error('fetch inesperado: ' + u);
  };
  const recovered = await mirrorImage('https://img.example/foto.png', { account, bucket: 'meu-bucket' });
  assert.match(recovered, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/meu-bucket\/o\/extensao-chrome%2F/);
  assert.equal(attempts, 2);
});

// ---- orquestração completa: reserva -> extrai -> classifica -> SEO -> publica -> conclui -----------------------

function databases() {
  const dbSql = new DatabaseSync(':memory:');
  dbSql.exec(`
    CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE extensions(id TEXT PRIMARY KEY, name TEXT, key_hash TEXT, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT, last_seen TEXT);
    CREATE TABLE discount_queue(id INTEGER PRIMARY KEY AUTOINCREMENT, extension_id TEXT NOT NULL, url TEXT NOT NULL, opengraph TEXT NOT NULL DEFAULT '{}', html_key TEXT, screenshot_key TEXT, image_key TEXT, page_title TEXT, affiliate_url TEXT, status TEXT NOT NULL DEFAULT 'pending', lease_token TEXT, lease_until TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, site_url TEXT, created_at TEXT NOT NULL, completed_at TEXT);
  `);
  const db = sqliteEnv(dbSql);
  const catalogSql = new DatabaseSync(':memory:');
  catalogSql.exec(`
    CREATE TABLE stores(id INTEGER PRIMARY KEY, name TEXT, domain TEXT, deleted_at TEXT);
    CREATE TABLE categories(id INTEGER PRIMARY KEY, name TEXT, description TEXT, deleted_at TEXT);
  `);
  const catalogDb = sqliteEnv(catalogSql);
  return { dbSql, catalogSql, db, catalogDb };
}
function sqliteEnv(sql) {
  return { prepare(query) { return { args: [], bind(...args) { this.args = args; return this; }, async first() { return sql.prepare(query).get(...this.args) ?? null; }, async run() { const r = sql.prepare(query).run(...this.args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }, async all() { return { results: sql.prepare(query).all(...this.args) }; } }; }, async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; } };
}

async function encryptedSettings() {
  const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const b64 = a => Buffer.from(a).toString('base64');
  const enc = async text => { const i = crypto.getRandomValues(new Uint8Array(12)); const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']); const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: i }, k, new TextEncoder().encode(text))); return b64(i) + '.' + b64(data); };
  return { SETTINGS_ENCRYPTION_KEY: b64(raw), encrypt: enc };
}

test('prepara e publica uma oferta da extensão de ponta a ponta (sem imagem, com classificação e SEO)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'Notebook', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://www.aliexpress.com/item/123.html', JSON.stringify({ 'og:title': 'Fritadeira Elétrica X' }), 'extensoes/ext-1/print.png', 'Fritadeira Elétrica X', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '1', editorTags: '1', editorSeoTitle: '1', editorSeoDescription: '1' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'AliExpress','aliexpress.com')").run();
  catalogSql.prepare("INSERT INTO categories(id,name,description) VALUES(1,'Eletroportáteis','')").run();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const r2 = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => png.buffer } : null };
  env.DISCOUNT_UPLOADS = r2;

  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); assert.equal(init.headers['x-api-key'], 'site-key'); return new Response('', { status: 201 }); }
    const body = JSON.parse(init.body);
    const content = body.messages[0].content;
    if (Array.isArray(content)) { calls.push(['vision', body]); return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Fritadeira Elétrica X', price_current: 89.9, price_original: 179.9, rating: 4.7, rating_count: 230, description: 'Fritadeira sem óleo compacta e fácil de limpar', coupon: {}, tags: ['Fritadeira'] }) } }] }); }
    if (content.includes('Classifique o produto')) { calls.push(['classify', body]); return Response.json({ choices: [{ message: { content: '{"response":{"categories":[1],"tags":["Eletroportátil"]}}' } }] }); }
    if (content.includes('título de meta SEO')) { calls.push(['seo-title', body]); return Response.json({ choices: [{ message: { content: '{"response":"Fritadeira X com 50% OFF"}' } }] }); }
    if (content.includes('Meta descrição')) { calls.push(['seo-description', body]); return Response.json({ choices: [{ message: { content: '{"response":"Compre a Fritadeira X com desconto exclusivo."}' } }] }); }
    if (content.includes('Extraia apenas fatos')) { calls.push(['structured', body]); return Response.json({ choices: [{ message: { content: '{"response":{"technical_specs":[{"label":"Tipo","value":"sem óleo"}],"selling_points":[{"title":"Fácil de limpar","description":"Praticidade para o dia a dia"}],"usage_steps":[]}}' } }] }); }
    throw new Error('chamada inesperada: ' + content.slice(0, 80));
  };

  await prepareExtensionOffers(env);

  const row = dbSql.prepare('SELECT status,error,lease_token,site_url FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null); assert.equal(row.lease_token, null);
  assert.match(row.site_url, /^https:\/\/descontobom\.com\/promocao\//);

  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.equal(publishBody.name, 'Fritadeira Elétrica X');
  assert.equal(publishBody.full_price, 179.9); assert.equal(publishBody.discounted_price, 89.9);
  assert.equal(publishBody.store.domain, 'aliexpress.com');
  assert.deepEqual(publishBody.categories, [{ id: 1 }]);
  assert.ok(publishBody.tags.includes('fritadeira')); assert.ok(publishBody.tags.includes('eletroportatil'));
  assert.equal(publishBody.images.length, 0); // sem og:image nesta captura
  assert.equal(publishBody.seo.title, 'Fritadeira X com 50% OFF');
  assert.equal(publishBody.seo.description, 'Compre a Fritadeira X com desconto exclusivo.');
  assert.deepEqual(publishBody.technical_specs, [{ label: 'Tipo', value: 'sem óleo' }]);
  assert.deepEqual(publishBody.selling_points, [{ title: 'Fácil de limpar', description: 'Praticidade para o dia a dia' }]);
  assert.deepEqual(publishBody.usage_steps, []);
  assert.ok(calls.some(([kind, body]) => kind === 'vision' && body.model === 'test/vision'));
  assert.ok(calls.some(([kind, body]) => kind === 'classify' && body.model === 'test/editor'));
  assert.ok(calls.some(([kind, body]) => kind === 'structured' && body.model === 'test/editor'));
});

test('prepareExtensionOffers: Mercado Livre usa o affiliate_url já montado pela extensão, sem rodar nenhuma lógica de afiliado (diferente de toda outra loja)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'Notebook', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,affiliate_url,created_at,status) VALUES(?,?,?,NULL,?,?,?,?,'pending')")
    .run('ext-1', 'https://www.mercadolivre.com.br/camisa-polo/p/MLB123', JSON.stringify({}), 'extensoes/ext-1/print.png', 'Camisa Polo', 'https://meli.la/1o9d2Hj', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorStructured: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'Mercado Livre','mercadolivre.com.br')").run();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  env.DISCOUNT_UPLOADS = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => png.buffer } : null };

  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    const body = JSON.parse(init.body);
    const content = body.messages[0].content;
    if (Array.isArray(content)) { return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Camisa Polo', price_current: 79.9, price_original: 129.9, rating: 4.5, rating_count: 50, description: 'Camisa polo slim fit.', coupon: {}, tags: [] }) } }] }); }
    throw new Error('chamada inesperada: ' + content.slice(0, 80));
  };

  await prepareExtensionOffers(env);

  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);

  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  // O afiliado já veio pronto da extensão (meli.la/...) — não é a URL crua do produto nem o resultado de
  // applyStaticAffiliate (que, sem regra pro Mercado Livre, devolveria a URL inalterada via awinAffiliateUrl).
  assert.equal(publishBody.store_url, 'https://meli.la/1o9d2Hj');
  assert.equal(publishBody.store_affiliate_url, 'https://meli.la/1o9d2Hj');
});

test('categoryModel do tipo Jev (typesafe/jev-*) usa o endpoint de decisões, não o chat normal (regressão: categoria sempre vazia em produção)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'Notebook', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://www.amazon.com.br/produto/dp/B01', JSON.stringify({}), 'extensoes/ext-1/print.png', 'Fritadeira Elétrica X', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryModel: 'typesafe/jev-1.14', categoryEnabled: '1', editorTags: '1' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'Amazon','amazon.com.br')").run();
  catalogSql.prepare("INSERT INTO categories(id,name,description) VALUES(1,'Eletroportáteis','')").run();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  env.DISCOUNT_UPLOADS = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => png.buffer } : null };

  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    if (u === 'https://openrouter.ai/api/alpha/decisions') { const body = JSON.parse(init.body); calls.push(['decisions', body]); return Response.json({ answers: { category_1: { noul: 0.92 } } }); }
    const body = JSON.parse(init.body);
    const content = body.messages[0].content;
    if (Array.isArray(content)) { calls.push(['vision', body]); return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Fritadeira Elétrica X', price_current: 89.9, price_original: 179.9, rating: 4.7, rating_count: 230, description: 'Fritadeira sem óleo compacta', coupon: {}, tags: [] }) } }] }); }
    if (content.includes('Sugira até 5 tags') && !content.includes('Classifique o produto')) { calls.push(['tags', body]); return Response.json({ choices: [{ message: { content: '{"response":{"tags":["Eletroportátil"]}}' } }] }); }
    throw new Error('chamada inesperada: ' + content.slice(0, 120));
  };

  await prepareExtensionOffers(env);

  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);

  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.deepEqual(publishBody.categories, [{ id: 1 }]); // a categoria chegou: não ficou vazia por causa do modelo Jev
  assert.ok(publishBody.tags.includes('eletroportatil'));
  const [, decisionBody] = calls.find(([kind]) => kind === 'decisions');
  assert.equal(decisionBody.model, 'typesafe/jev-1.14');
  assert.ok(decisionBody.questions.category_1); // uma pergunta noul por categoria, não um prompt de chat
  assert.ok(calls.some(([kind, body]) => kind === 'tags' && body.model === 'test/editor')); // tags no editorModel, não no Jev
});

test('imagem: prioriza a foto já buscada pela extensão (image_key) sobre o og:image, sem baixar da CDN da loja (ver fetchProductImage no background.js)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = JSON.stringify({ client_email: 'spider@example.iam.gserviceaccount.com', private_key: pem });
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY, FIREBASE_SERVICE_ACCOUNT: account };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,image_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,?,'pending')")
    .run('ext-1', 'https://loja.example/p/1', JSON.stringify({ 'og:image': 'https://cdn.loja.example/bloqueada.jpg' }), 'extensoes/ext-1/print.png', 'extensoes/ext-1/foto.jpg', 'Produto', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorTags: '0', editorSeoTitle: '0', editorSeoDescription: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'Loja Genérica','loja.example')").run();

  const screenshotPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const productJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0]);
  env.DISCOUNT_UPLOADS = {
    get: async key => {
      if (key === 'extensoes/ext-1/print.png') return { arrayBuffer: async () => screenshotPng.buffer };
      if (key === 'extensoes/ext-1/foto.jpg') return { arrayBuffer: async () => productJpeg.buffer };
      return null;
    },
  };

  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    if (u === 'https://oauth2.googleapis.com/token') { calls.push(['oauth', u]); return Response.json({ access_token: 'tok-123' }); }
    if (u.startsWith('https://storage.googleapis.com/upload/storage/v1/b/')) { calls.push(['upload', u]); return new Response('{}', { status: 200 }); }
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages[0].content)) { calls.push(['vision', u]); return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Produto X', price_current: 50, price_original: 100 }) } }] }); }
    calls.push(['unexpected', u]);
    throw new Error('chamada inesperada: ' + u);
  };

  await prepareExtensionOffers(env);

  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  assert.ok(!calls.some(([kind, u]) => typeof u === 'string' && u.includes('cdn.loja.example'))); // nunca baixou da CDN bloqueada por antibot
  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.match(publishBody.seo.picture, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/amadeus-632a3\.appspot\.com\/o\/extensao-chrome%2F/);
  assert.equal(publishBody.images[0].url, publishBody.seo.picture);
});

test('imagem: AliExpress ignora image_key e og:image (ambos podem ser o logo genérico da marca) e extrai a foto real do HTML (regressão: publicação 2000037681, Smartwatch D20 publicado com o logo da AliExpress)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = JSON.stringify({ client_email: 'spider@example.iam.gserviceaccount.com', private_key: pem });
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY, FIREBASE_SERVICE_ACCOUNT: account };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,image_key,page_title,created_at,status) VALUES(?,?,?,?,?,?,?,?,'pending')")
    .run('ext-1', 'https://pt.aliexpress.com/item/1005012210241010.html', JSON.stringify({ 'og:image': 'https://ae-pic-a1.aliexpress-media.com/kf/logo-generico.png' }), 'extensoes/ext-1/pagina.html', 'extensoes/ext-1/print.png', 'extensoes/ext-1/foto-errada.webp', 'Smartwatch D20', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorTags: '0', editorSeoTitle: '0', editorSeoDescription: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'AliExpress','aliexpress.com')").run();

  const screenshotPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const wrongImageWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]); // o logo genérico, se o pipeline cair nele por engano
  const html = '<meta property="og:image" content="https://ae-pic-a1.aliexpress-media.com/kf/logo-generico.png"><img class="aec-image mainImage--c5g3ygxE" src="https://ae-pic-a1.aliexpress-media.com/kf/real.jpg">';
  env.DISCOUNT_UPLOADS = {
    get: async key => {
      if (key === 'extensoes/ext-1/print.png') return { arrayBuffer: async () => screenshotPng.buffer };
      if (key === 'extensoes/ext-1/pagina.html') return { text: async () => html };
      if (key === 'extensoes/ext-1/foto-errada.webp') return { arrayBuffer: async () => wrongImageWebp.buffer }; // nunca deveria ser lida
      return null;
    },
  };

  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    if (u === 'https://oauth2.googleapis.com/token') { calls.push(['oauth', u]); return Response.json({ access_token: 'tok-123' }); }
    if (u.startsWith('https://storage.googleapis.com/upload/storage/v1/b/')) { calls.push(['upload', u]); return new Response('{}', { status: 200 }); }
    if (u === 'https://ae-pic-a1.aliexpress-media.com/kf/real.jpg') { calls.push(['real-image', u]); return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0]), { status: 200 }); }
    if (u === 'https://ae-pic-a1.aliexpress-media.com/kf/logo-generico.png') { calls.push(['logo-generico', u]); throw new Error('não deveria baixar o og:image genérico da AliExpress'); }
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages[0].content)) { calls.push(['vision', u]); return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Smartwatch D20', price_current: 36.85, price_original: 37.99 }) } }] }); }
    calls.push(['unexpected', u]);
    throw new Error('chamada inesperada: ' + u);
  };

  await prepareExtensionOffers(env);

  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  assert.ok(calls.some(([kind]) => kind === 'real-image')); // extraiu e baixou a foto real do HTML
  assert.ok(!calls.some(([kind]) => kind === 'logo-generico')); // nunca tentou o og:image genérico
  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.match(publishBody.seo.picture, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/amadeus-632a3\.appspot\.com\/o\/extensao-chrome%2F/);
});

test('imagem: og:image sem protocolo ("//cdn.../foto.jpg", ex.: Lojas Renner) é normalizado pra https:// antes de baixar (regressão: oferta publicada sem foto)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = JSON.stringify({ client_email: 'spider@example.iam.gserviceaccount.com', private_key: pem });
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY, FIREBASE_SERVICE_ACCOUNT: account };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://loja.example/p/1', JSON.stringify({ 'og:image': '//img.loja.example/item/123/large/3.jpg' }), 'extensoes/ext-1/print.png', 'Produto', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorTags: '0', editorSeoTitle: '0', editorSeoDescription: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'Loja Genérica','loja.example')").run();

  const productJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0]);
  env.DISCOUNT_UPLOADS = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => productJpeg.buffer } : null };

  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://img.loja.example/item/123/large/3.jpg') { calls.push(['image', u]); return new Response(productJpeg, { status: 200 }); }
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    if (u === 'https://oauth2.googleapis.com/token') { calls.push(['oauth', u]); return Response.json({ access_token: 'tok-123' }); }
    if (u.startsWith('https://storage.googleapis.com/upload/storage/v1/b/')) { calls.push(['upload', u]); return new Response('{}', { status: 200 }); }
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages[0].content)) { calls.push(['vision', u]); return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Produto X', price_current: 50, price_original: 100 }) } }] }); }
    calls.push(['unexpected', u]);
    throw new Error('chamada inesperada: ' + u);
  };

  await prepareExtensionOffers(env);

  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  assert.ok(calls.some(([kind, u]) => kind === 'image' && u === 'https://img.loja.example/item/123/large/3.jpg')); // baixou com https: adicionado, não a URL crua sem protocolo
  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.match(publishBody.seo.picture, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/amadeus-632a3\.appspot\.com\/o\/extensao-chrome%2F/);
});

test('sem print capturado falha sem chamar nenhuma IA', async (t) => {
  const { dbSql, db, catalogDb } = databases();
  const now = new Date().toISOString();
  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', now);
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES('ext-1','https://loja.example/p/1','{}',NULL,NULL,NULL,?,'pending')").run(now);
  let fetchCalled = false;
  const original = globalThis.fetch; globalThis.fetch = async () => { fetchCalled = true; throw new Error('não deveria chamar fetch'); };
  t.after(() => { globalThis.fetch = original; });
  await prepareExtensionOffers({ DB: db, CATALOG_DB: catalogDb });
  assert.equal(fetchCalled, false);
  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'failed'); assert.match(row.error, /print/i);
});

test('não reserva item de extensão desativada', async () => {
  const { dbSql, db, catalogDb } = databases();
  const now = new Date().toISOString();
  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,0,?)').run('ext-1', 'X', 'hash', now);
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES('ext-1','https://loja.example/p/1','{}',NULL,NULL,NULL,?,'pending')").run(now);
  await prepareExtensionOffers({ DB: db, CATALOG_DB: catalogDb });
  const row = dbSql.prepare('SELECT status FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'pending'); // intocado: extensão desativada
});

test('Shopee: bloqueia sem credenciais de afiliado, resolve o offerLink via API e publica com ele no lugar da URL crua (regressão: oferta publicada sem link de afiliado)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://shopee.com.br/Produto-i.111.23398444154', JSON.stringify({}), 'extensoes/ext-1/print.png', 'Produto', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorTags: '0', editorSeoTitle: '0', editorSeoDescription: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'Shopee','shopee.com.br')").run();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  env.DISCOUNT_UPLOADS = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => png.buffer } : null };

  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    if (u === 'https://open-api.affiliate.shopee.com.br/graphql') { calls.push(['shopee', JSON.parse(init.body)]); return Response.json({ data: { productOfferV2: { nodes: [{ offerLink: 'https://s.shopee.com.br/2qXAN5iwCd' }] } } }); }
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages[0].content)) return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Produto X', price_current: 50, price_original: 100 }) } }] });
    throw new Error('chamada inesperada: ' + u);
  };

  // sem credenciais cadastradas: bloqueia (igual Publisher.kt recusa publicar Shopee sem offerLink da nossa conta)
  await prepareExtensionOffers(env);
  let row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'failed');
  assert.match(row.error, /credenciais de afiliado da Shopee/);
  assert.equal(calls.length, 0); // nem chegou a chamar a API da Shopee nem a visão (falha antes, sem desperdiçar chamadas)

  // com credenciais: resolve o offerLink pela API e usa no lugar da URL crua
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('storeCredential:shopee.com.br:app_key', await encrypt('minha-chave'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('storeCredential:shopee.com.br:app_secret', await encrypt('meu-segredo'));
  dbSql.prepare("UPDATE discount_queue SET status='pending',attempts=0 WHERE id=1").run();
  await prepareExtensionOffers(env);
  row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.equal(publishBody.store_url, 'https://s.shopee.com.br/2qXAN5iwCd');
  assert.equal(publishBody.store_affiliate_url, 'https://s.shopee.com.br/2qXAN5iwCd');
  const [, shopeeBody] = calls.find(([kind]) => kind === 'shopee');
  assert.match(shopeeBody.query, /productOfferV2\(itemId:23398444154\)/);
});

test('AliExpress: sem credencial publica com a URL original (sem bloqueio); com credencial, resolve o promotion_link pela API (regressão: oferta publicada sem link de afiliado)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://pt.aliexpress.com/item/1005010528743939.html?gatewayAdapt=glo2bra', JSON.stringify({}), 'extensoes/ext-1/print.png', 'Produto', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorTags: '0', editorSeoTitle: '0', editorSeoDescription: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'AliExpress','aliexpress.com')").run();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  env.DISCOUNT_UPLOADS = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => png.buffer } : null };

  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    if (u === 'https://api-sg.aliexpress.com/sync') { calls.push(['aliexpress', Object.fromEntries(new URLSearchParams(init.body))]); return Response.json({ aliexpress_affiliate_productdetail_get_response: { resp_result: { result: { products: { product: [{ promotion_link: 'https://s.click.aliexpress.com/s/pyFri10M6ltAv61YZY9TfrxiDa' }] } } } } }); }
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages[0].content)) return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Ventilador de Teto', price_current: 80, price_original: 120 }) } }] });
    throw new Error('chamada inesperada: ' + u);
  };

  // sem credenciais cadastradas: publica normalmente com a URL original (AliExpress não bloqueia, diferente da Shopee)
  await prepareExtensionOffers(env);
  let row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  let [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.equal(publishBody.store_affiliate_url, 'https://pt.aliexpress.com/item/1005010528743939.html?gatewayAdapt=glo2bra');
  assert.equal(calls.some(([kind]) => kind === 'aliexpress'), false); // nem tentou a API sem credencial

  // com credenciais: resolve o promotion_link pela API e usa no lugar da URL crua
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('storeCredential:aliexpress.com:app_key', await encrypt('minha-chave'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('storeCredential:aliexpress.com:app_secret', await encrypt('meu-segredo'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('storeCredential:aliexpress.com:tracking_id', await encrypt('minha-trilha'));
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://pt.aliexpress.com/item/1005010528743939.html?gatewayAdapt=glo2bra', JSON.stringify({}), 'extensoes/ext-1/print.png', 'Produto', now);
  await prepareExtensionOffers(env);
  row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=2').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  [, publishBody] = calls.filter(([kind]) => kind === 'publish').at(-1);
  assert.equal(publishBody.store_url, 'https://s.click.aliexpress.com/s/pyFri10M6ltAv61YZY9TfrxiDa');
  assert.equal(publishBody.store_affiliate_url, 'https://s.click.aliexpress.com/s/pyFri10M6ltAv61YZY9TfrxiDa');
  const [, aliBody] = calls.find(([kind]) => kind === 'aliexpress');
  assert.equal(aliBody.tracking_id, 'minha-trilha');
  assert.equal(aliBody.product_ids, '1005010528743939');
});

test('KaBuM: publica com a URL embrulhada na rede Awin (regressão: oferta publicada sem link de afiliado, igual Shopee/AliExpress)', async (t) => {
  const { dbSql, catalogSql, db, catalogDb } = databases();
  const { SETTINGS_ENCRYPTION_KEY, encrypt } = await encryptedSettings();
  const env = { DB: db, CATALOG_DB: catalogDb, SETTINGS_ENCRYPTION_KEY };

  dbSql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run('ext-1', 'X', 'hash', new Date().toISOString());
  const now = new Date().toISOString();
  dbSql.prepare("INSERT INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,page_title,created_at,status) VALUES(?,?,?,NULL,?,?,?,'pending')")
    .run('ext-1', 'https://www.kabum.com.br/produto/123456/placa-de-video', JSON.stringify({}), 'extensoes/ext-1/print.png', 'Produto', now);
  for (const [key, value] of Object.entries({ siteUrl: 'https://descontobom.com', visionModel: 'test/vision', editorModel: 'test/editor', categoryEnabled: '0', editorTags: '0', editorSeoTitle: '0', editorSeoDescription: '0' })) dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(key, value);
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('visionApiKey', await encrypt('openrouter-key'));
  dbSql.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('siteApiKey', await encrypt('site-key'));
  catalogSql.prepare("INSERT INTO stores(id,name,domain) VALUES(1,'Kabum','kabum.com.br')").run();

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  env.DISCOUNT_UPLOADS = { get: async key => key === 'extensoes/ext-1/print.png' ? { arrayBuffer: async () => png.buffer } : null };

  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://descontobom.com/api/promotions') { calls.push(['publish', JSON.parse(init.body)]); return new Response('', { status: 201 }); }
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages[0].content)) return Response.json({ choices: [{ message: { content: JSON.stringify({ is_product_page: true, name: 'Placa de Vídeo', price_current: 2000, price_original: 2500 }) } }] });
    throw new Error('chamada inesperada: ' + u);
  };

  await prepareExtensionOffers(env);
  const row = dbSql.prepare('SELECT status,error FROM discount_queue WHERE id=1').get();
  assert.equal(row.status, 'done'); assert.equal(row.error, null);
  const [, publishBody] = calls.find(([kind]) => kind === 'publish');
  assert.equal(publishBody.store_url, 'https://www.awin1.com/cread.php?awinmid=17729&awinaffid=1705131&ued=' + encodeURIComponent('https://www.kabum.com.br/produto/123456/placa-de-video'));
  assert.equal(publishBody.store_affiliate_url, publishBody.store_url);
});
