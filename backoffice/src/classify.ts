/** Mantém os prompts e o contrato em sincronia com Editor.kt e Llm.kt da Spider. */
export const DESCRIPTION_PROMPT = "\n\nPreciso que você gere um texto alternativo focado em SEO para essa promoção, utilizando as seguintes tags HTML:\n\t1.\tUtilize <h2> e <h3> para títulos e subtítulos, focando em termos relevantes para SEO e que correspondam a buscas comuns dos usuários.\n\t2.\tDestaque pontos importantes usando <strong> e <i>.\n\t3.\tCrie listas organizadas usando <ul> ou <ol>, com itens estruturados em <li>.\n\t4.\tSe for necessário apresentar definições, utilize a tag <dl> para listas de descrição.\n\t5.\tO texto deve ter entre 300 a 3000 palavras, dividido em seções e com uma estrutura otimizada para SEO.\n\t6.\tEvite copiar o conteúdo da descrição original, mas utilize as informações de base. Não adicione informações que não existam na descrição original.\n\t7.\tO texto deve ser informal, parecendo ser escrito por uma pessoa. Alguns emojis podem ser adicionados ao longo do texto para aumentar a humanização.\n\t8.\tAo final do texto, convide o leitor a participar do grupo de promoções do DescontoBom no Telegram, usando o link https://t.me/DescontoBomOnline. Destaque as promoções são liberadas em tempo real nos grupos do DescontoBom.\nA estrutura ideal do texto deve conter:\n\t•\tTítulo principal com palavras-chave relevantes para o produto.\n\t•\tSubtítulos que correspondam a buscas comuns dos usuários.\n\t•\tDescrição detalhada do produto, destacando seus benefícios e diferenciais.\n\t•\tTom de voz informacional\n\t•\tPonto de vista na segunda pessoa do singular. Exemplo: Você, seu, sua\n\t•\tO público alvo devem ser Brasileiros, falantes de português\n\t•\tCaso a oferta seja de um produto comprado principalmente por mulheres, escreva um texto mais emocional, otimista e intimista.\n\t•\tCaso a oferta seja de um produto comprado principalmente por homens, escreva um texto mais racional, destacando aspectos técnicos.\nA estrutura ideal do texto não deve conter:\n\t•\tA mesma informação repetida diversas vezes (ex: nome da loja ou textos apelativos do tipo \"compre agora\", \"oportunidade única\", etc)\n\t•\tLinks para outros sites, exceto os mencionados nesse prompt.\n\t•\tOutras tags HTML\n\t•\tTerminar com uma seção de \"Conclusão\" ou \"Chamada para Ação\"\nO objetivo é criar um texto otimizado para motores de busca e atrair tráfego orgânico, além de aumentar as chances de conversão. A resposta deve ser apenas o HTML do texto gerado.\n";
interface Env { DB:D1Database; CATALOG_DB:D1Database; SETTINGS_ENCRYPTION_KEY?:string }
export type Category={id:number;name:string;description:string};
export type Offer={name:string;description:string;store_name:string;full_price:number;discounted_price:number;rating:number;rating_count:number};
export type Tag={name:string;slug:string};
export type Suggestion={categories:number[]|null;tags:string[]|null};
const fail=(error:string,status:number)=>Response.json({error},{status,headers:{'Cache-Control':'no-store'}});
const slug=(s:string)=>s.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase().trim().replace(/\s+/g,'-').replace(/[^a-z0-9-]+/g,'');
export function buildBase(p:Offer,tags:Tag[]):string {
 const slugs=new Set(tags.map(t=>t.slug));
 if(p.full_price>0&&p.discounted_price>0&&p.discounted_price<=p.full_price*0.5+0.005)slugs.add('50-porcento-off');
 if(p.discounted_price>=0.01&&p.discounted_price<=20)slugs.add('achadinhos');
 const extra:string[]=[];
 if(slugs.has('frete-gratis'))extra.push('Frete Grátis');
 if(slugs.has('amazon-prime'))extra.push('É Amazon Prime');
 if(slugs.has('achadinhos'))extra.push('É um achadinho');
 if(slugs.has('50-porcento-off'))extra.push('Metade (ou menos) do preço original');
 if(p.rating>0&&p.rating_count>0)extra.push(`Avaliação ${p.rating.toFixed(1)} de 5, com ${p.rating_count} avaliações`);
 return `Eu tenho uma promoção de um produto com as seguintes informações:\n# Título:\n${p.name}\n# Descrição original:\n"${p.description||''}"\n# Loja do Desconto:\n${p.store_name||''}\n`+(extra.length?`#  Informações Adicionais:\n${extra.map(x=>`\t•\t${x}\n`).join('')}\n`:'');
}
export function buildPrompt(base:string,categories:Category[],tags:boolean, settings:Map<string,string> = new Map()):string {
 let prompt=base;
 if(categories.length)prompt+='\n'+(settings.get('promptCategories')||'Classifique o produto em até duas categorias da lista abaixo. Escolha apenas IDs existentes e apropriados; se não houver correspondência confiável, devolva uma lista vazia.')+'\n'+categories.map(c=>`- ${c.id}: ${c.name}`+(c.description?` — ${c.description}`:'')).join('\n');
 if(tags)prompt+='\n'+(settings.get('promptTags')||'Sugira até 5 tags curtas, relevantes e reutilizáveis para o produto.');
 return prompt+'\nResponda somente com JSON neste formato: {"response": {"categories": [1], "tags": ["Tag"]}}. Use arrays vazios quando não houver opção confiável.';
}
export function parseChat(content:string,categories:Category[],includeTags:boolean):Suggestion {
 const a=content.indexOf('{'),b=content.lastIndexOf('}');let result:any;
 try{result=JSON.parse(content.slice(a,b+1)).response}catch{throw new Error('Resposta de classificação inválida')}
 if(!result||typeof result!=='object'||(categories.length&&!Array.isArray(result.categories))||(includeTags&&!Array.isArray(result.tags)))throw new Error('Resposta de classificação inválida');
 const valid=new Set(categories.map(c=>c.id));
 const ids=categories.length?[...new Set((result.categories as unknown[]).map(x=>typeof x==='number'?x:typeof x==='string'&&/^\d+$/.test(x)?Number(x):0).filter(x=>valid.has(x)))].slice(0,2):null;
 const found=includeTags?(result.tags as unknown[]).filter((x):x is string=>typeof x==='string').map(x=>x.trim()).filter(x=>x.length>=2&&x.length<=30&&slug(x).length>=2).slice(0,5):null;
 return {categories:ids,tags:found};
}
export function parseDecision(body:any,categories:Category[]):number[] {
 const answers=body?.answers;if(!answers||typeof answers!=='object')throw new Error('Resposta de classificação inválida');
 return categories.map(c=>{const score=answers[`category_${c.id}`]?.noul;if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>1)throw new Error('Resposta de classificação inválida');return {id:c.id,score}}).filter(c=>c.score>=0.8).sort((a,b)=>b.score-a.score).slice(0,2).map(c=>c.id);
}
async function decrypt(value:string,key:string):Promise<string>{
 const [iv,data]=value.split('.');if(!iv||!data)throw Error('Credencial inválida');
 const bytes=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const k=await crypto.subtle.importKey('raw',bytes(key),'AES-GCM',false,['decrypt']);
 return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv)},k,bytes(data)));
}
export async function post(path:string,key:string,body:object,timeoutMs=90000):Promise<any>{
 const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{const r=await fetch('https://openrouter.ai'+path,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','X-Title':'DescontoBom Manager'},body:JSON.stringify(body),signal:controller.signal});
  if(!r.ok){const label=r.status===429?'O modelo está temporariamente indisponível (limite de requisições).':`Falha no OpenRouter (HTTP ${r.status}).`;throw new Error(label)}
  return await r.json();
 }finally{clearTimeout(timer)}
}
export async function chat(key:string,model:string,base:string,categories:Category[],tags:boolean,settings:Map<string,string>):Promise<Suggestion>{
 const prompt=buildPrompt(base,categories,tags,settings);
 const call=(json:boolean,tokens:number)=>post('/api/v1/chat/completions',key,{model,temperature:0.4,max_tokens:tokens,...(json?{response_format:{type:'json_object'}}:{}),usage:{include:true},messages:[{role:'user',content:prompt}]});
 let result=await call(true,3000),text=result?.choices?.[0]?.message?.content;
 if(typeof text!=='string'||!text.trim()){result=await call(false,6000);text=result?.choices?.[0]?.message?.content}
 if(typeof text!=='string'||!text.trim())throw new Error('O modelo não retornou uma resposta válida.');
 return parseChat(text,categories,tags);
}
export async function decisions(key:string,model:string,base:string,categories:Category[],settings:Map<string,string>):Promise<number[]>{
 const questions=Object.fromEntries(categories.map(c=>[`category_${c.id}`,{type:'noul',instructions:(settings.get('promptDecision')||'Este produto pertence à categoria {{category}}? {{description}}').replace('{{category}}',c.name).replace('{{description}}',c.description.slice(0,2000))} ]));
 return parseDecision(await post('/api/alpha/decisions',key,{model,state:base.slice(0,12000),questions}),categories);
}
export async function reclassify(request:Request,env:Env,id:number):Promise<Response>{
 if(request.method!=='POST')return fail('Método não permitido',405);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return fail('Origem inválida',403);
 const [offer,categories,tagRows,records]=await Promise.all([
  env.CATALOG_DB.prepare(`SELECT p.name,COALESCE(p.description,'') AS description,COALESCE(s.name,'') AS store_name,p.full_price,p.discounted_price,p.rating,p.rating_count FROM publishings pb JOIN catalog_latest cl ON cl.product_id=pb.product_id AND cl.publishing_id=pb.id JOIN products p ON p.id=cl.product_id LEFT JOIN stores s ON s.id=cl.store_id WHERE pb.id=? AND pb.deleted_at IS NULL AND p.deleted_at IS NULL`).bind(id).first<Offer>(),
  env.CATALOG_DB.prepare("SELECT id,name,COALESCE(description,'') AS description FROM categories WHERE deleted_at IS NULL ORDER BY name").all<Category>(),
  env.CATALOG_DB.prepare('SELECT t.name,t.slug FROM publishings pb JOIN catalog_latest cl ON cl.product_id=pb.product_id AND cl.publishing_id=pb.id JOIN product_tags pt ON pt.product_id=pb.product_id JOIN tags t ON t.id=pt.tag_id WHERE pb.id=? AND t.deleted_at IS NULL ORDER BY t.name').bind(id).all<Tag>(),
  env.DB.prepare("SELECT key,value FROM app_settings WHERE key IN ('visionApiKey','editorModel','categoryModel','categoryEnabled','editorTags','promptCategories','promptTags','promptDecision')").all<{key:string;value:string}>()
 ]);
 if(!offer)return fail('Oferta não encontrada ou desativada.',404);
 const settings=new Map(records.results.map(r=>[r.key,r.value]));
 const useCategories=settings.get('categoryEnabled')!=='0',useTags=settings.get('editorTags')==='1';
 if(!useCategories&&!useTags)return fail('Ative a classificação de categorias ou a geração de tags nas configurações do app.',400);
 if(useCategories&&!categories.results.length)return fail('Nenhuma categoria cadastrada para classificar.',400);
 const encrypted=settings.get('visionApiKey');if(!encrypted||!env.SETTINGS_ENCRYPTION_KEY)return fail('Configure a chave OpenRouter nas configurações do app.',503);
 let key:string;try{key=await decrypt(encrypted,env.SETTINGS_ENCRYPTION_KEY)}catch{return fail('Não foi possível acessar a chave OpenRouter.',503)}
 const editor=settings.get('editorModel')||'google/gemini-2.5-flash-lite',model=settings.get('categoryModel')||editor;
 const isDecision=model.replace(/^~/,'').toLowerCase().startsWith('typesafe/jev');
 const base=buildBase(offer,tagRows.results);
 try{
  let result:Suggestion={categories:null,tags:null};
  if(useCategories&&(!isDecision&&model===editor))result=await chat(key,model,base,categories.results,useTags,settings);
  else {
   const [ids,tags]=await Promise.all([useCategories?(isDecision?decisions(key,model,base,categories.results,settings):chat(key,model,base,categories.results,false,settings).then(r=>r.categories)):Promise.resolve(null),useTags?chat(key,editor,base,[],true,settings).then(r=>r.tags):Promise.resolve(null)]);
   result={categories:ids,tags};
  }
  return Response.json(result,{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e){console.error('Falha ao reclassificar oferta:',e instanceof Error?e.message:'erro desconhecido');return fail(e instanceof Error&&e.message.includes('HTTP')||e instanceof Error&&e.message.includes('limite de requisições')?e.message:'Não foi possível obter sugestões da IA. Tente novamente.',502)}
}

/** Otimização manual usa o texto enviado pelo editor, sem gravar a oferta. */
export async function optimizeDescription(request:Request,env:Env,id:number):Promise<Response>{
 if(request.method!=='POST')return fail('Método não permitido',405);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return fail('Origem inválida',403);
 const contentLength=Number(request.headers.get('Content-Length')||0);if(contentLength>210000)return fail('Descrição muito longa.',413);
 let input:{description?:unknown;name?:unknown};try{const body=await request.text();if(body.length>210000)return fail('Descrição muito longa.',413);input=JSON.parse(body)}catch{return fail('Dados inválidos.',400)}
 if(!input||typeof input.description!=='string'||!input.description.trim()||input.description.length>50000||(input.name!==undefined&&(typeof input.name!=='string'||input.name.length>300)))return fail('Informe uma descrição de até 50.000 caracteres.',400);
 const [offer,tags,records]=await Promise.all([
  env.CATALOG_DB.prepare(`SELECT p.name,COALESCE(p.description,'') AS description,COALESCE(s.name,'') AS store_name,p.full_price,p.discounted_price,p.rating,p.rating_count FROM publishings pb JOIN catalog_latest cl ON cl.product_id=pb.product_id AND cl.publishing_id=pb.id JOIN products p ON p.id=cl.product_id LEFT JOIN stores s ON s.id=cl.store_id WHERE pb.id=? AND pb.deleted_at IS NULL AND p.deleted_at IS NULL`).bind(id).first<Offer>(),
  env.CATALOG_DB.prepare('SELECT t.name,t.slug FROM publishings pb JOIN catalog_latest cl ON cl.product_id=pb.product_id AND cl.publishing_id=pb.id JOIN product_tags pt ON pt.product_id=pb.product_id JOIN tags t ON t.id=pt.tag_id WHERE pb.id=? AND t.deleted_at IS NULL ORDER BY t.name').bind(id).all<Tag>(),
  env.DB.prepare("SELECT key,value FROM app_settings WHERE key IN ('visionApiKey','editorModel','promptDescription')").all<{key:string;value:string}>()
 ]);
 if(!offer)return fail('Oferta não encontrada ou desativada.',404);
 const settings=new Map(records.results.map(r=>[r.key,r.value])),encrypted=settings.get('visionApiKey');
 if(!encrypted||!env.SETTINGS_ENCRYPTION_KEY)return fail('Configure a chave OpenRouter nas configurações do app.',503);
 let key:string;try{key=await decrypt(encrypted,env.SETTINGS_ENCRYPTION_KEY)}catch{return fail('Não foi possível acessar a chave OpenRouter.',503)}
 const model=settings.get('editorModel')||'google/gemini-2.5-flash-lite';
 const base=buildBase({...offer,description:input.description,name:typeof input.name==='string'&&input.name.trim()?input.name.trim():offer.name},tags.results);
 try{
  const result=await post('/api/v1/chat/completions',key,{model,temperature:0.4,max_tokens:36000,usage:{include:true},messages:[{role:'user',content:base+(settings.get('promptDescription')||DESCRIPTION_PROMPT)}]},150000);
  const text=result?.choices?.[0]?.message?.content;if(typeof text!=='string'||!text.trim())return fail('A IA não retornou uma descrição válida. O texto original foi mantido.',502);
  const block=text.trim().match(/```(?:html)?\s*([\s\S]*?)```/i),html=(block?block[1]:text).trim();
  if(!html||html.length>50000)return fail('A resposta da IA está vazia ou ultrapassa o limite da descrição.',502);
  return Response.json({html},{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e){console.error('Falha ao otimizar descrição:',e instanceof Error?e.message:'erro desconhecido');return fail(e instanceof Error&&(e.message.includes('HTTP')||e.message.includes('limite de requisições'))?e.message:'Não foi possível otimizar a descrição. O texto original foi mantido.',502)}
}
