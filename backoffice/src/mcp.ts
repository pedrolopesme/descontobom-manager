import { adminify } from './admin.ts';
import { createSpecial, addSpecialOffer, getSpecial, updateSpecial, uploadSpecialImage, saveSpecialItem, saveFeaturedOffers, searchSpecialOffers, SpecialValidationError } from './mcp-specials.ts';
import { searchCatalogPublications } from './mcp-publications.ts';
import { FEATURED_TITLE_MAX, FEATURED_SUBTITLE_MAX, FEATURED_OFFER_NAME_MAX, FEATURED_NOTE_MAX, FEATURED_OFFERS_MAX } from './specials.ts';
interface Env { DB: D1Database; CATALOG_DB: D1Database; CATEGORY_MEDIA?: R2Bucket }
const KEY_NAME = 'mcp_api_key_sha256';
const MCP_URL = 'https://manager.descontobom.com/mcp';
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const jsonHeaders = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' };
const digest = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))), b=>b.toString(16).padStart(2,'0')).join('');
function same(a:string,b:string):boolean { let diff=a.length ^ b.length; for(let i=0;i<Math.max(a.length,b.length);i++) diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0); return diff===0; }
export async function mcpKeyPage(req:Request,env:Env,headers:Record<string,string>):Promise<Response> {
  let newKey='';
  if (req.method==='POST') {
    if (req.headers.get('Origin') !== new URL(req.url).origin) return new Response('Origem inválida',{status:403,headers});
    const action=String((await req.formData()).get('action')||'');
    if(action==='generate') {
      const bytes=crypto.getRandomValues(new Uint8Array(32));
      newKey='dbmcp_'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
      await env.DB.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(KEY_NAME,await digest(newKey)).run();
    } else if(action==='revoke') {
      await env.DB.prepare('DELETE FROM app_settings WHERE key=?').bind(KEY_NAME).run();
      return Response.redirect(new URL('/integracoes/mcp?revogada=1',req.url).toString(),303);
    } else return new Response('Ação inválida',{status:400,headers});
  } else if(req.method!=='GET') return new Response('Método não permitido',{status:405,headers});
  const configured=!!(await env.DB.prepare('SELECT 1 FROM app_settings WHERE key=?').bind(KEY_NAME).first());
  const body=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Integrações MCP | Manager</title><style>
  .mcp-wrap{max-width:960px}.mcp-intro{color:#746c81;line-height:1.5}.mcp-panel{background:#fff;border:1px solid #e9e5ef;border-radius:16px;padding:24px;margin:18px 0}.mcp-badge{display:inline-block;border-radius:99px;padding:5px 10px;background:${configured?'#e7f7ee':'#f3f2f5'};color:${configured?'#187044':'#71697b'};font-weight:700;font-size:12px}.mcp-url,.mcp-key{display:block;background:#f7f4fc;border:1px solid #e8def8;border-radius:10px;padding:14px;overflow-wrap:anywhere;font:13px ui-monospace,monospace}.mcp-key{color:#54219a;font-weight:700}.mcp-warning{padding:14px;border-radius:10px;background:#fff4de;color:#79500d}.mcp-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}.mcp-cards{display:grid;grid-template-columns:1fr 1fr;gap:12px}.mcp-tool{border:1px solid #eee8f5;border-radius:12px;padding:16px}.mcp-tool p{color:#746c81;margin:7px 0 0}.mcp-panel h2{margin-top:0}@media(max-width:700px){.mcp-cards{grid-template-columns:1fr}}
  </style></head><body><header></header><main><div class="mcp-wrap"><div class="page-heading"><div><div class="page-kicker">Integrações</div><h1>Integração MCP</h1><p class="mcp-intro">Conecte um assistente de IA ao Manager para preparar páginas especiais e adicionar ofertas.</p></div></div>
  ${newKey?`<div class="mcp-warning" role="status"><strong>Copie a chave agora.</strong> Ela aparece somente nesta tela. Gerar uma nova chave invalida a anterior.<code class="mcp-key">${esc(newKey)}</code></div>`:''}
  ${new URL(req.url).searchParams.get('revogada')==='1'?'<div class="mcp-warning" role="status">Chave revogada. As conexões existentes perderam acesso.</div>':''}
  <section class="mcp-panel"><h2>Conexão</h2><span class="mcp-badge">${configured?'Chave configurada':'Chave não configurada'}</span><p class="mcp-intro">Endereço do servidor MCP</p><code class="mcp-url">${MCP_URL}</code><p class="mcp-intro">Use um cliente MCP com transporte HTTP e configure o cabeçalho <code>Authorization: Bearer SUA_CHAVE</code>. A chave permite criar e editar páginas especiais; compartilhe apenas com clientes de sua confiança.</p><div class="mcp-actions"><form method="post"><input type="hidden" name="action" value="generate"><button>${configured?'Gerar nova chave':'Gerar chave de acesso'}</button></form>${configured?'<form method="post" data-confirm-msg="Revogar a chave desconectará os clientes MCP. Continuar?"><input type="hidden" name="action" value="revoke"><button class="danger">Revogar chave</button></form>':''}</div></section>
  <section class="mcp-panel"><h2>Ferramentas disponíveis</h2><div class="mcp-cards"><div class="mcp-tool"><strong>Criar página especial</strong><p>Define textos, cores, SEO, grupos e itens. Por padrão, cria um rascunho com prévia; pode publicar quando solicitado explicitamente.</p></div><div class="mcp-tool"><strong>Adicionar publicação</strong><p>Vincula uma oferta existente a um grupo da página. Pode criar o grupo se necessário.</p></div><div class="mcp-tool"><strong>Consultar páginas</strong><p>Lista páginas ou recupera conteúdo, itens e ofertas vinculadas.</p></div><div class="mcp-tool"><strong>Atualizar página</strong><p>Altera textos, cores, nota e SEO, com verificação de versão opcional.</p></div><div class="mcp-tool"><strong>Enviar imagem</strong><p>Atualiza a imagem do topo ou de compartilhamento, respeitando as regras do editor.</p></div><div class="mcp-tool"><strong>Salvar item</strong><p>Cria ou edita itens e vincula ou desvincula publicações.</p></div><div class="mcp-tool"><strong>Salvar ofertas selecionadas</strong><p>Cria ou reescreve uma vitrine de até 12 ofertas escolhidas à mão, com título, subtítulo e o motivo de cada escolha.</p></div><div class="mcp-tool"><strong>Buscar publicações</strong><p>Pesquisa ofertas no catálogo por nome, loja ou endereço.</p></div><div class="mcp-tool"><strong>Consultar catálogo</strong><p>Pesquisa publicações por nome, categoria, tags e status, com paginação.</p></div></div></section></div></main></body></html>`;
  return new Response(adminify(body,'mcp'),{headers});
}
const quantitySchema={type:'integer',minimum:1,maximum:99,description:'Quantas vezes comprar a oferta (não quantas unidades a escola pede). Omitido vale 1.'};
const itemSchema={type:'object',additionalProperties:false,properties:{name:{type:'string',description:'Nome curto do item, até 120 caracteres.'},description:{type:'string',description:'Detalhes opcionais, até 300 caracteres.'},publication:{type:'string',description:'Slug ou URL da oferta em descontobom.com, opcional.'},quantity:quantitySchema},required:['name']};
export const MCP_TOOLS = [
  {name:'criar_pagina_especial',description:'Cria uma página especial completa, com personalização e grupos. Por padrão cria rascunho; publish=true publica explicitamente. URLs de imagem devem ser mídias já cadastradas em /midia/especiais/.',inputSchema:{type:'object',additionalProperties:false,properties:{title:{type:'string'},description:{type:'string'},slug:{type:'string'},label:{type:'string'},notice:{type:'string'},background_color:{type:'string',description:'Cor em #RRGGBB.'},hero_image_url:{type:'string'},hero_image_alt:{type:'string'},seo_title:{type:'string'},seo_description:{type:'string'},og_title:{type:'string'},og_description:{type:'string'},og_image_url:{type:'string'},note:{type:'string'},publish:{type:'boolean',default:false},groups:{type:'array',minItems:1,maxItems:20,items:{type:'object',additionalProperties:false,properties:{name:{type:'string'},items:{type:'array',items:itemSchema}},required:['name','items']}}},required:['title','description','groups']}},
  {name:'adicionar_publicacao_pagina_especial',description:'Adiciona uma publicação existente a uma lista da página especial; se o grupo não existir, cria o grupo. Repetir a mesma oferta no mesmo grupo não duplica.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},group_name:{type:'string'},publication:{type:'string',description:'Slug ou URL de /promocao/ no DescontoBom.'},name:{type:'string',description:'Nome curto opcional; usa o nome do produto se omitido.'},description:{type:'string'},quantity:quantitySchema},required:['page_id','group_name','publication']}},
  {name:'obter_pagina_especial',description:'Lista páginas especiais ou obtém todos os campos e itens de uma página por ID ou slug.',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},slug:{type:'string'}}}},
  {name:'atualizar_pagina_especial',description:'Atualiza parcialmente textos, cor, nota e SEO. Não altera slug nem status. expected_updated_at detecta conflitos.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},expected_updated_at:{type:'string'},title:{type:'string'},description:{type:'string'},label:{type:'string'},notice:{type:'string'},note:{type:'string'},background_color:{type:'string'},hero_image_alt:{type:'string'},seo_title:{type:'string'},seo_description:{type:'string'},og_title:{type:'string'},og_description:{type:'string'}},required:['page_id']}},
  {name:'enviar_imagem_especial',description:'Envia imagem em base64 sem data:, validando conteúdo e dimensões; kind hero ou og.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},kind:{type:'string',enum:['hero','og']},content:{type:'string'},alt:{type:'string',description:'Texto alternativo, somente para hero.'}},required:['page_id','kind','content']}},
  {name:'salvar_item_pagina_especial',description:'Cria ou edita item. Com item_id preserva o identificador; publication vazia desvincula a oferta. Sem quantity, a quantidade atual do item é mantida.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},group_name:{type:'string'},name:{type:'string'},description:{type:'string'},item_id:{type:'string'},publication:{type:'string'},quantity:quantitySchema},required:['page_id','group_name','name','description']}},
  {name:'salvar_ofertas_selecionadas_pagina_especial',description:`Cria ou reescreve uma vitrine "Ofertas selecionadas" de uma página especial. Sem component_id cria o componente (no fim da página ou na position pedida); com component_id substitui título, subtítulo e a lista inteira, na ordem enviada, preservando o id das ofertas que continuam na vitrine. Até ${FEATURED_OFFERS_MAX} ofertas, sem repetir publicação. Se alguma publicação não existir, nada é gravado.`,inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},component_id:{type:'integer',description:'Vitrine existente a substituir; omitido cria uma nova.'},position:{type:'integer',minimum:0,description:'Posição do componente na página; omitido cria no fim e mantém a posição ao atualizar.'},expected_updated_at:{type:'string',description:'updated_at lido da página; detecta edição concorrente.'},title:{type:'string',description:`Título da vitrine, até ${FEATURED_TITLE_MAX} caracteres.`},subtitle:{type:'string',description:`Subtítulo opcional, até ${FEATURED_SUBTITLE_MAX} caracteres.`},offers:{type:'array',minItems:1,maxItems:FEATURED_OFFERS_MAX,items:{type:'object',additionalProperties:false,properties:{publication:{type:'string',description:'Slug ou URL de /promocao/ no DescontoBom.'},name:{type:'string',description:`Nome curto opcional, até ${FEATURED_OFFER_NAME_MAX}; vazio usa o nome do produto.`},note:{type:'string',description:`Motivo da escolha, até ${FEATURED_NOTE_MAX} caracteres.`}},required:['publication']}}},required:['page_id','title','offers']}},
  {name:'buscar_publicacoes',description:'Busca publicações por texto ou URL, opcionalmente filtrando por nome ou ID da loja.',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{q:{type:'string'},store:{anyOf:[{type:'string'},{type:'integer',minimum:1}]},limit:{type:'integer',minimum:1,maximum:20}},required:['q']}},
  {name:'buscar_publicacoes_catalogo',description:'Pesquisa a publicação atual de cada produto combinando nome, categoria, tags e status registrado, ordenadas por data decrescente. Tags são cumulativas (todas devem estar presentes). Use next_cursor para a próxima página. status filtra o valor gravado; state é o estado calculado na exibição.',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{q:{type:'string',description:'Nome do produto, com busca por prefixo e sem distinção de acentos; mínimo 2 caracteres.'},category:{anyOf:[{type:'string',description:'Slug da categoria.'},{type:'integer',minimum:1,description:'ID da categoria.'}]},tags:{type:'array',maxItems:8,items:{type:'string'},description:'Slugs das tags; a oferta deve possuir todas.'},status:{type:'string',enum:['active','expired'],description:'Status gravado no catálogo. Pode diferir de state, que considera validade e última conferência.'},limit:{type:'integer',minimum:1,maximum:20,default:20},cursor:{type:'string',description:'next_cursor devolvido pela página anterior, com os mesmos filtros.'}}}},
];
const TOOL_HANDLERS:Record<string,(env:Env,args:unknown)=>Promise<Record<string,unknown>>> = {
  criar_pagina_especial:createSpecial,
  adicionar_publicacao_pagina_especial:addSpecialOffer,
  obter_pagina_especial:getSpecial,
  atualizar_pagina_especial:updateSpecial,
  enviar_imagem_especial:uploadSpecialImage,
  salvar_item_pagina_especial:saveSpecialItem,
  salvar_ofertas_selecionadas_pagina_especial:saveFeaturedOffers,
  buscar_publicacoes:searchSpecialOffers,
  buscar_publicacoes_catalogo:searchCatalogPublications,
};
function rpc(id:unknown,result:unknown,status=200) { return Response.json({jsonrpc:'2.0',id,result},{status,headers:jsonHeaders}); }
function error(id:unknown,code:number,message:string,status=200) { return Response.json({jsonrpc:'2.0',id,error:{code,message}},{status,headers:jsonHeaders}); }
export async function mcpEndpoint(req:Request,env:Env):Promise<Response> {
  const origin=req.headers.get('Origin');
  if(origin && origin!==new URL(req.url).origin) return new Response('Origem inválida',{status:403,headers:jsonHeaders});
  const bearer=req.headers.get('Authorization')?.match(/^Bearer\s+(dbmcp_[0-9a-f]{64})$/i)?.[1] || '';
  const stored=await env.DB.prepare('SELECT value FROM app_settings WHERE key=?').bind(KEY_NAME).first<{value:string}>();
  if (!bearer || !stored?.value || !same(await digest(bearer),stored.value)) return new Response('Não autorizado',{status:401,headers:{...jsonHeaders,'WWW-Authenticate':'Bearer realm="DescontoBom MCP"'}});
  if(req.method==='GET' || req.method==='DELETE') return new Response(null,{status:405,headers:{...jsonHeaders,Allow:'POST'}});
  if(req.method!=='POST') return new Response('Método não permitido',{status:405,headers:{...jsonHeaders,Allow:'POST'}});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')||'')) return new Response('Content-Type deve ser application/json',{status:415,headers:jsonHeaders});
  const maxImage=750*1024, maxDefault=131072;
  if(Number(req.headers.get('Content-Length')||0)>maxImage) return new Response('Requisição grande demais',{status:413,headers:jsonHeaders});
  const reader=req.body?.getReader(); let size=0, raw=''; const decoder=new TextDecoder();
  if(reader) { while(true) { const part=await reader.read(); if(part.done) break; size+=part.value.length; if(size>maxImage) {await reader.cancel();return new Response('Requisição grande demais',{status:413,headers:jsonHeaders});} raw+=decoder.decode(part.value,{stream:true}); } raw+=decoder.decode(); }
  let msg:any; try {msg=JSON.parse(raw)} catch {return error(null,-32700,'JSON inválido',400)}
  if(size>maxDefault && !(msg?.method==='tools/call' && msg?.params?.name==='enviar_imagem_especial')) return new Response('Requisição grande demais',{status:413,headers:jsonHeaders});
  if(!msg || Array.isArray(msg) || msg.jsonrpc!=='2.0' || typeof msg.method!=='string' || (msg.id!==undefined && typeof msg.id!=='string' && !(typeof msg.id==='number' && Number.isSafeInteger(msg.id)))) return error(null,-32600,'Requisição inválida',400);
  if(msg.id===undefined) return new Response(null,{status:202,headers:jsonHeaders});
  const version=req.headers.get('MCP-Protocol-Version');
  if(version && !['2025-03-26','2025-06-18','2025-11-25','2026-07-28'].includes(version)) return error(msg.id,-32600,'Versão MCP não suportada',400);
  const modern=version==='2026-07-28';
  if (modern) {
    const meta=msg.params?._meta;
    let name=req.headers.get('Mcp-Name');
    try { if(name?.startsWith('=?base64?') && name.endsWith('?=')) name=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(Uint8Array.from(atob(name.slice(9,-2)),c=>c.charCodeAt(0))); } catch { return error(msg.id,-32020,'Cabeçalho Mcp-Name inválido',400); }
    if (meta?.['io.modelcontextprotocol/protocolVersion']!==version || req.headers.get('Mcp-Method')!==msg.method || (msg.method==='tools/call' && name!==msg.params?.name)) return error(msg.id,-32020,'Cabeçalhos MCP não correspondem à requisição',400);
    if(!meta?.['io.modelcontextprotocol/clientInfo'] || !meta?.['io.modelcontextprotocol/clientCapabilities']) return error(msg.id,-32602,'Metadados do cliente MCP ausentes',400);
  }
  if(msg.method==='server/discover' && modern) return rpc(msg.id,{resultType:'complete',supportedVersions:['2026-07-28','2025-11-25','2025-06-18','2025-03-26'],capabilities:{tools:{}},_meta:{'io.modelcontextprotocol/serverInfo':{name:'descontobom-manager',version:'1.0.0'}},instructions:'Páginas são criadas como rascunho, salvo publish=true.'});
  if(msg.method==='initialize') { const requested=msg.params?.protocolVersion; return rpc(msg.id,{protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(requested)?requested:'2025-11-25',capabilities:{tools:{listChanged:false}},serverInfo:{name:'descontobom-manager',version:'1.0.0'},instructions:'Use ferramentas apenas para as ações solicitadas pelo usuário. Páginas são criadas como rascunho salvo publish=true.'}); }
  if(msg.method==='ping') return rpc(msg.id,{});
  if(msg.method==='tools/list') return rpc(msg.id,{...(modern?{resultType:'complete'}:{}),tools:MCP_TOOLS});
  if(msg.method==='tools/call') {
    const name=msg.params?.name;
    if(typeof name!=='string' || !Object.hasOwn(TOOL_HANDLERS,name)) return error(msg.id,-32602,'Ferramenta desconhecida.');
    try { const result=await TOOL_HANDLERS[name](env,msg.params?.arguments); return rpc(msg.id,{...(modern?{resultType:'complete'}:{}),content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result}); }
    catch(e) { if (!(e instanceof SpecialValidationError)) console.error('Falha na ferramenta MCP', e); const message=e instanceof SpecialValidationError?e.message:'Não foi possível concluir a operação.'; return rpc(msg.id,{...(modern?{resultType:'complete'}:{}),isError:true,content:[{type:'text',text:message}]}); }
  }
  return error(msg.id,-32601,'Método não encontrado.',modern?404:200);
}
