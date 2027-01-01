import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {mcpEndpoint,mcpKeyPage} from '../src/mcp.ts';
import {specials} from '../src/specials.ts';
import {specialsEditorScript} from '../src/specials-editor.ts';
import {createSpecial,addSpecialOffer,getSpecial,updateSpecial,uploadSpecialImage,saveSpecialItem,saveFeaturedOffers,saveDynamicOffers,findTaxonomy,removeSpecialComponent,publishSpecialPage,searchSpecialOffers,queueOfferUrl} from '../src/mcp-specials.ts';
import {searchCatalogPublications} from '../src/mcp-publications.ts';
function d1(db){return {prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},async first(){return db.prepare(this.sql).get(...this.args)||null},async all(){return {results:db.prepare(this.sql).all(...this.args)}},async run(){const r=db.prepare(this.sql).run(...this.args);return {meta:{changes:r.changes,last_row_id:r.lastInsertRowid}}}}},async batch(statements){db.exec('BEGIN');try {const result=[];for(const s of statements)result.push(await s.run());db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}}}
function setup(){const settings=new DatabaseSync(':memory:');settings.exec("CREATE TABLE app_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);CREATE TABLE mcp_api_keys(id TEXT PRIMARY KEY,name TEXT NOT NULL,key_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_used TEXT);CREATE TABLE telegram_source_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,chat_id TEXT NOT NULL,message_id INTEGER NOT NULL,url TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL,lease_until TEXT,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,completed_at TEXT,UNIQUE(chat_id,message_id,url));CREATE UNIQUE INDEX active_url ON telegram_source_queue(url) WHERE status IN ('pending','leased')");const catalog=new DatabaseSync(':memory:');for(const migration of ['0008_special_pages.sql','0009_special_pages_home.sql','0010_special_page_background.sql','0011_special_hero_style.sql'])catalog.exec(readFileSync(new URL('../migrations/'+migration,import.meta.url),'utf8'));catalog.exec("CREATE TABLE products(id TEXT PRIMARY KEY,name TEXT,deleted_at TEXT);CREATE TABLE publishings(id INTEGER PRIMARY KEY,deleted_at TEXT);CREATE TABLE catalog_latest(product_id TEXT,publishing_id INTEGER,slug TEXT);INSERT INTO products VALUES('p1','Caderno universitário',NULL),('p2','Caneta azul',NULL);INSERT INTO publishings VALUES(1,NULL),(2,NULL);INSERT INTO catalog_latest VALUES('p1',1,'caderno-123'),('p2',2,'caneta-456')");catalog.exec("ALTER TABLE products ADD COLUMN picture TEXT;ALTER TABLE products ADD COLUMN discounted_price REAL;ALTER TABLE products ADD COLUMN full_price REAL;ALTER TABLE publishings ADD COLUMN offer_status TEXT;ALTER TABLE publishings ADD COLUMN expired_at TEXT;ALTER TABLE publishings ADD COLUMN last_checked_at TEXT;ALTER TABLE catalog_latest ADD COLUMN offer_status TEXT;ALTER TABLE catalog_latest ADD COLUMN publish_on TEXT;ALTER TABLE catalog_latest ADD COLUMN store_id INTEGER;CREATE TABLE stores(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO stores VALUES(1,'Amazon');UPDATE catalog_latest SET store_id=1,publish_on='2026-12-20T00:00:00Z',offer_status='active';UPDATE products SET discounted_price=20,full_price=30");catalog.exec("CREATE VIRTUAL TABLE products_fts USING fts5(name,tokenize='unicode61 remove_diacritics 2');INSERT INTO products_fts(rowid,name) SELECT rowid,name FROM products;");const files=new Map();const bucket={async put(k,v,o){files.set(k,{bytes:v,options:o})},async delete(k){files.delete(k)}};return {settings,catalog,files,env:{DB:d1(settings),CATALOG_DB:d1(catalog),CATEGORY_MEDIA:bucket}}}
const args={title:'Volta às Aulas',description:'Ofertas para preparar o ano.',label:'Especial',background_color:'#F0E1FF',seo_title:'Volta às aulas',groups:[{name:'Papelaria',items:[{name:'Caderno',publication:'https://descontobom.com/promocao/caderno-123'}]}]};
const send=(env,token,msg,extra={})=>mcpEndpoint(new Request('https://manager.descontobom.com/mcp',{method:'POST',headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json',...extra},body:JSON.stringify(msg)}),env);
const keyForm=(env,body)=>mcpKeyPage(new Request('https://manager.descontobom.com/integracoes/mcp',{method:'POST',headers:{Origin:'https://manager.descontobom.com','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body)}),env,{'Cache-Control':'no-store'});
async function key(env,name='Cliente de teste'){const html=await (await keyForm(env,{action:'generate',name})).text();return html.match(/dbmcp_[0-9a-f]{64}/)[0]}
const keyPage=env=>mcpKeyPage(new Request('https://manager.descontobom.com/integracoes/mcp'),env,{'Cache-Control':'no-store'}).then(r=>r.text());

test('cria página personalizada em rascunho e vincula produto à lista',async()=>{const {env,catalog}=setup();const r=await createSpecial(env,args);assert.equal(r.status,'draft');assert.match(r.preview_url,/previa=/);const page=catalog.prepare('SELECT * FROM special_pages').get();assert.equal(page.slug,'volta-as-aulas');assert.equal(page.label,'Especial');assert.equal(page.background_color,'#F0E1FF');const c=JSON.parse(catalog.prepare('SELECT config FROM special_components').get().config);assert.equal(c.groups[0].items[0].product_id,'p1')});
test('publicação explícita exige itens e valida dados antes de gravar',async()=>{const {env,catalog}=setup();await assert.rejects(createSpecial(env,{...args,publish:true,groups:[{name:'A',items:[]}]}));await assert.rejects(createSpecial(env,{...args,background_color:'red'}));await assert.rejects(createSpecial(env,{...args,groups:[{name:'A',items:[{name:'X',publication:'https://outro.com/promocao/caderno-123'}]}]}));assert.equal(catalog.prepare('SELECT COUNT(*) n FROM special_pages').get().n,0);const result=await createSpecial(env,{...args,publish:true});assert.equal(result.status,'published')});
test('publicar com o card da home incompleto avisa, mas publica',async()=>{
 const {env}=setup();
 // Criada já publicada, sem nome curto nem seção: a página vai ao ar e a resposta diz o que falta.
 const criada=await createSpecial(env,{...args,publish:true});
 assert.equal(criada.status,'published');
 assert.match(criada.warning,/sem o nome curto, a seção e a imagem do card/);

 // Rascunho não avisa nada: ainda não há card no ar.
 const rascunho=await createSpecial(env,{...args,slug:'outra-pagina'});
 assert.equal(rascunho.warning,undefined);
 const aoPublicar=await publishSpecialPage(env,{page_id:rascunho.page_id,status:'published'});
 assert.equal(aoPublicar.status,'published');
 assert.match(aoPublicar.warning,/sem o nome curto, a seção e a imagem do card/);

 // Com o card completo e fora da listagem, nada é avisado.
 await updateSpecial(env,{page_id:rascunho.page_id,listed:0});
 const semCard=await publishSpecialPage(env,{page_id:rascunho.page_id,status:'draft'});
 assert.equal(semCard.warning,undefined);
 assert.equal((await publishSpecialPage(env,{page_id:rascunho.page_id,status:'published'})).warning,undefined);
});

test('adiciona oferta, evita repetição e cria grupo quando necessário',async()=>{const {env,catalog}=setup();const page=await createSpecial(env,args);const result=await addSpecialOffer(env,{page_id:page.page_id,group_name:'Canetas',publication:'caneta-456'});assert.equal(result.already_present,false);const repeat=await addSpecialOffer(env,{page_id:page.page_id,group_name:'canetas',publication:'caneta-456'});assert.equal(repeat.already_present,true);const config=JSON.parse(catalog.prepare('SELECT config FROM special_components').get().config);assert.equal(config.groups.length,2);assert.equal(config.groups[1].items.length,1);assert.equal(config.groups[1].items[0].product_id,'p2')});
test('MCP exige chave, negocia protocolo e expõe as ferramentas',async()=>{const {env,settings}=setup();const token=await key(env);assert.notEqual(settings.prepare('SELECT key_hash FROM mcp_api_keys').get().key_hash,token);assert.equal((await send(env,'dbmcp_'+'0'.repeat(64),{jsonrpc:'2.0',id:1,method:'tools/list'})).status,401);let r=await send(env,token,{jsonrpc:'2.0',id:2,method:'initialize',params:{protocolVersion:'2025-11-25'}});assert.equal((await r.json()).result.protocolVersion,'2025-11-25');r=await send(env,token,{jsonrpc:'2.0',id:3,method:'tools/list'});assert.equal((await r.json()).result.tools.length,14);assert.equal((await send(env,token,{jsonrpc:'2.0',method:'notifications/initialized'})).status,202);assert.equal((await send(env,token,{jsonrpc:'2.0',id:4,method:'ping'},{Origin:'https://malicioso.example'})).status,403)});
test('MCP executa as ferramentas e revogar impede chamadas',async()=>{const {env,settings}=setup();const token=await key(env);let r=await send(env,token,{jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'criar_pagina_especial',arguments:args}});let out=await r.json();assert.equal(out.result.structuredContent.status,'draft');const id=out.result.structuredContent.page_id;r=await send(env,token,{jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'adicionar_publicacao_pagina_especial',arguments:{page_id:id,group_name:'Papelaria',publication:'caneta-456'}}});out=await r.json();assert.equal(out.result.structuredContent.product_id,'p2');await keyForm(env,{action:'revoke',id:settings.prepare('SELECT id FROM mcp_api_keys').get().id});assert.equal((await send(env,token,{jsonrpc:'2.0',id:7,method:'ping'})).status,401)});
test('MCP atual descobre servidor e valida cabeçalhos espelhados',async()=>{const {env}=setup();const token=await key(env);const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}};const headers={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'server/discover'};let r=await send(env,token,{jsonrpc:'2.0',id:8,method:'server/discover',params:{_meta:meta}},headers);assert.equal((await r.json()).result.resultType,'complete');r=await send(env,token,{jsonrpc:'2.0',id:9,method:'tools/list',params:{_meta:meta}},headers);assert.equal(r.status,400);assert.equal((await r.json()).error.code,-32020);r=await send(env,token,{jsonrpc:'2.0',id:10,method:'tools/list',params:{_meta:meta}},{...headers,'Mcp-Method':'tools/list'});assert.equal((await r.json()).result.tools.length,14)});
test('alteração concorrente não é sobrescrita ao adicionar oferta',async()=>{const {env,catalog}=setup();const page=await createSpecial(env,args);const original=env.CATALOG_DB.batch.bind(env.CATALOG_DB);env.CATALOG_DB.batch=async statements=>{catalog.prepare('UPDATE special_components SET config=?').run('{"note":"mudança concorrente","groups":[]}');return original(statements)};await assert.rejects(addSpecialOffer(env,{page_id:page.page_id,group_name:'Papelaria',publication:'caneta-456'}),/alterada simultaneamente/);assert.match(catalog.prepare('SELECT config FROM special_components').get().config,/mudança concorrente/)});
test('cada chave tem nome e vive por conta própria; revogar derruba só ela',async()=>{
 const {env,settings}=setup();
 const desktop=await key(env,'Assistente da sala'), code=await key(env,'Robô noturno');
 assert.notEqual(desktop,code);
 // Gerar uma chave nova não mexe nas anteriores: as duas respondem.
 assert.equal((await send(env,desktop,{jsonrpc:'2.0',id:1,method:'ping'})).status,200);
 assert.equal((await send(env,code,{jsonrpc:'2.0',id:2,method:'ping'})).status,200);
 // A tela lista as duas pelo nome, e nunca a chave em si.
 const html=await keyPage(env);
 assert.match(html,/Assistente da sala/);assert.match(html,/Robô noturno/);
 assert.doesNotMatch(html,/dbmcp_/);
 // Revogar uma derruba só ela.
 const {id}=settings.prepare('SELECT id FROM mcp_api_keys WHERE name=?').get('Assistente da sala');
 assert.equal((await keyForm(env,{action:'revoke',id})).status,303);
 assert.equal((await send(env,desktop,{jsonrpc:'2.0',id:3,method:'ping'})).status,401);
 assert.equal((await send(env,code,{jsonrpc:'2.0',id:4,method:'ping'})).status,200);
 assert.doesNotMatch(await keyPage(env),/Assistente da sala/);
 // Revogar de novo a mesma chave não apaga outra.
 assert.equal((await keyForm(env,{action:'revoke',id})).status,404);
 assert.equal(settings.prepare('SELECT COUNT(*) n FROM mcp_api_keys').get().n,1);
});
test('chave sem nome não é criada e formulário de outra origem é recusado',async()=>{
 const {env,settings}=setup();
 const semNome=await (await keyForm(env,{action:'generate',name:'   '})).text();
 assert.doesNotMatch(semNome,/dbmcp_/);
 assert.match(semNome,/Dê um nome/);
 assert.equal(settings.prepare('SELECT COUNT(*) n FROM mcp_api_keys').get().n,0);
 const token=await key(env,'Assistente da sala');
 // Reenviar o formulário (F5) não cria uma gêmea indistinguível na lista.
 const repetida=await (await keyForm(env,{action:'generate',name:'assistente DA sala'})).text();
 assert.doesNotMatch(repetida,/dbmcp_/);
 assert.match(repetida,/Já existe uma chave/);
 assert.equal(settings.prepare('SELECT COUNT(*) n FROM mcp_api_keys').get().n,1);
 const bad=await mcpKeyPage(new Request('https://manager.descontobom.com/integracoes/mcp',{method:'POST',headers:{Origin:'https://outro.example','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({action:'revoke'})}),env,{});
 assert.equal(bad.status,403);
 assert.equal((await send(env,token,{jsonrpc:'2.0',id:1,method:'ping'})).status,200);
});
test('o uso da chave é registrado, sem uma escrita por requisição',async()=>{
 const {env,settings}=setup();
 const token=await key(env);
 assert.equal(settings.prepare('SELECT last_used FROM mcp_api_keys').get().last_used,null);
 assert.match(await keyPage(env),/nunca/);
 await send(env,token,{jsonrpc:'2.0',id:1,method:'ping'});
 const first=settings.prepare('SELECT last_used FROM mcp_api_keys').get().last_used;
 assert.ok(first);
 await send(env,token,{jsonrpc:'2.0',id:2,method:'ping'});
 assert.equal(settings.prepare('SELECT last_used FROM mcp_api_keys').get().last_used,first);
 // Passados mais de 5 min, a chamada seguinte atualiza.
 const antigo=new Date(Date.now()-10*60000).toISOString();
 settings.prepare('UPDATE mcp_api_keys SET last_used=?').run(antigo);
 await send(env,token,{jsonrpc:'2.0',id:3,method:'ping'});
 assert.notEqual(settings.prepare('SELECT last_used FROM mcp_api_keys').get().last_used,antigo);
});

test('envio de desconto entra na fila do Manager, sem repetir o que já aguarda',async()=>{
 const {env,settings}=setup();
 const url='https://loja.com.br/produto?variante=2';
 const first=await queueOfferUrl(env,{url});
 assert.equal(first.duplicate,false);
 assert.equal(first.status,'pending');
 assert.ok(first.queue_id>0);
 const row=settings.prepare('SELECT chat_id,url,status FROM telegram_source_queue').get();
 assert.deepEqual([row.chat_id,row.url,row.status],['__manager__',url,'pending']);
 // O mesmo endereço aguardando não entra duas vezes; devolve o envio que já existe.
 const again=await queueOfferUrl(env,{url:' '+url+' '});
 assert.equal(again.duplicate,true);
 assert.equal(again.queue_id,first.queue_id);
 assert.equal(settings.prepare('SELECT COUNT(*) n FROM telegram_source_queue').get().n,1);
 // Depois que o envio sai da fila, o mesmo endereço pode ser enviado de novo.
 settings.prepare("UPDATE telegram_source_queue SET status='done'").run();
 const retry=await queueOfferUrl(env,{url});
 assert.equal(retry.duplicate,false);
 assert.notEqual(retry.queue_id,first.queue_id);
 assert.equal(settings.prepare('SELECT COUNT(*) n FROM telegram_source_queue').get().n,2);
});
test('envio recusa endereço inválido, interno ou do próprio site sem enfileirar',async()=>{
 const {env,settings}=setup();
 for(const url of ['','   ','loja.com.br/produto','ftp://loja.com.br/p','http://localhost/p','http://192.168.0.3/p','https://user:senha@loja.com.br/p','https://loja.com.br/com espaco','https://descontobom.com/promocao/caderno-123','https://loja.com.br/'+'a'.repeat(2048)])
  await assert.rejects(queueOfferUrl(env,{url}),/URL|endereço/i,`aceitou ${url}`);
 await assert.rejects(queueOfferUrl(env,{}),/Informe a URL/);
 assert.equal(settings.prepare('SELECT COUNT(*) n FROM telegram_source_queue').get().n,0);
});
const png=(w,h,n=33)=>{const b=new Uint8Array(n);b.set([137,80,78,71,13,10,26,10]);new DataView(b.buffer).setUint32(16,w);new DataView(b.buffer).setUint32(20,h);return Buffer.from(b).toString('base64')};
test('obtém lista e página com IDs, publicação e estado',async()=>{const {env}=setup();const page=await createSpecial(env,args);const list=await getSpecial(env,{});assert.equal(list.pages[0].total_items,1);const detail=await getSpecial(env,{slug:page.slug});assert.equal(detail.title,args.title);assert.equal(detail.groups[0].items[0].publication.slug,'caderno-123');assert.ok(detail.groups[0].items[0].id);assert.ok(detail.preview_url);assert.ok(detail.updated_at)});
test('atualização parcial preserva campos, limpa opcionais e detecta conflito',async()=>{const {env,catalog}=setup();const page=await createSpecial(env,args);const before=await getSpecial(env,{page_id:page.page_id});const updated=await updateSpecial(env,{page_id:page.page_id,label:'',note:'Nova nota',seo_title:'Novo SEO',expected_updated_at:before.updated_at});const now=await getSpecial(env,{page_id:page.page_id});assert.equal(now.title,args.title);assert.equal(now.label,null);assert.equal(now.note,'Nova nota');assert.equal(now.seo_title,'Novo SEO');assert.notEqual(updated.updated_at,before.updated_at);await assert.rejects(updateSpecial(env,{page_id:page.page_id,title:'Outro',expected_updated_at:before.updated_at}),/alterada/);await assert.rejects(updateSpecial(env,{page_id:page.page_id,status:'published'}),/Slug e status/);assert.equal(catalog.prepare('SELECT status FROM special_pages').get().status,'draft')});
test('upload validado envia imagem para R2 e grava caminho, dimensões e alt',async()=>{const {env,files,catalog}=setup();const page=await createSpecial(env,args);const result=await uploadSpecialImage(env,{page_id:page.page_id,kind:'hero',content:png(1200,700),alt:'Mochila'});assert.equal(result.width,1200);assert.equal(result.height,700);assert.equal(result.size,33);assert.match(result.url,/^\/midia\/especiais\//);assert.equal(files.size,1);const row=catalog.prepare('SELECT hero_image_url,hero_image_alt FROM special_pages').get();assert.equal(row.hero_image_url,result.url);assert.equal(row.hero_image_alt,'Mochila');const og=await uploadSpecialImage(env,{page_id:page.page_id,kind:'og',content:png(1200,630)});assert.equal(og.width,1200);assert.equal(og.height,630)});
test('upload rejeita tipo falso, dimensão errada, base64 inválido e excesso',async()=>{const {env,files}=setup();const page=await createSpecial(env,args);const send=input=>uploadSpecialImage(env,{page_id:page.page_id,kind:'hero',...input});await assert.rejects(send({content:Buffer.from('isto não é imagem').toString('base64')}),/JPG|PNG|WebP/);await assert.rejects(send({content:png(400,100)}),/1000/);await assert.rejects(send({content:'não é base64!'}),/base64/);await assert.rejects(send({content:'data:image/png;base64,AAAA'}),/base64/);await assert.rejects(send({content:png(1200,700,512001)}),/500 KB/);await assert.rejects(uploadSpecialImage(env,{page_id:page.page_id,kind:'og',content:png(1200,629)}),/1200×630/);assert.equal(files.size,0)});
test('salva item sem oferta e edita preservando ID; vazio desvincula',async()=>{const {env}=setup();const page=await createSpecial(env,args);const created=await saveSpecialItem(env,{page_id:page.page_id,group_name:'Papelaria',name:'Régua',description:''});assert.equal(created.product_id,null);const edited=await saveSpecialItem(env,{page_id:page.page_id,group_name:'Papelaria',name:'Régua 30 cm',description:'Transparente',item_id:created.item_id,publication:'caneta-456'});assert.equal(edited.item_id,created.item_id);assert.equal(edited.product_id,'p2');const removed=await saveSpecialItem(env,{page_id:page.page_id,group_name:'Papelaria',name:'Régua 30 cm',description:'',item_id:created.item_id,publication:''});assert.equal(removed.item_id,created.item_id);assert.equal(removed.product_id,null)});
test('vitrine por MCP: diagramação ao criar, troca sem tocar nas ofertas e valor inválido',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,args), pageId=page.page_id;
 // Sem layout, a vitrine nasce em "cards" e o padrão nem vai para o JSON.
 const padrao=await saveFeaturedOffers(env,{page_id:pageId,title:'Escolhas',offers:[{publication:'caderno-123'}]});
 assert.equal(padrao.layout,'cards');
 assert.equal(JSON.parse(catalog.prepare('SELECT config FROM special_components WHERE id=?').get(padrao.component_id).config).layout,undefined);

 // Criar já com diagramação, e o aviso de quantidade fora da faixa ideal.
 const grade=await saveFeaturedOffers(env,{page_id:pageId,title:'Grade',layout:'grid',offers:[{publication:'caderno-123'},{publication:'caneta-456'}]});
 assert.equal(grade.layout,'grid');
 assert.match(grade.warning,/4 a 12 ofertas/);
 assert.match(padrao.warning,/2 a 6 ofertas; esta vitrine tem 1/,'cards com 1 oferta está fora da faixa ideal');

 // Editar só a diagramação: ofertas, ids, ordem, título e subtítulo ficam como estavam.
 const antes=await getSpecial(env,{page_id:pageId});
 const vitrineAntes=antes.components.find(c=>c.component_id===grade.component_id);
 const trocada=await saveFeaturedOffers(env,{page_id:pageId,component_id:grade.component_id,layout:'ranking'});
 assert.equal(trocada.layout,'ranking');
 assert.equal(trocada.title,'Grade');
 assert.deepEqual(trocada.offers.map(o=>[o.id,o.product_id,o.note]),vitrineAntes.offers.map(o=>[o.id,o.product_id,o.note]));
 assert.equal(trocada.created,false);

 // Trocar as ofertas sem enviar layout não apaga a diagramação.
 const novasOfertas=await saveFeaturedOffers(env,{page_id:pageId,component_id:grade.component_id,offers:[{publication:'caneta-456',note:'Só esta'}]});
 assert.equal(novasOfertas.layout,'ranking');
 assert.deepEqual(novasOfertas.offers.map(o=>o.product_id),['p2']);
 assert.equal(novasOfertas.offers[0].id,vitrineAntes.offers.find(o=>o.product_id==='p2').id,'oferta que continua mantém o id');
 assert.equal(JSON.parse(catalog.prepare('SELECT config FROM special_components WHERE id=?').get(grade.component_id).config).layout,'ranking');

 // Subtítulo: ausente mantém, vazio limpa.
 await saveFeaturedOffers(env,{page_id:pageId,component_id:grade.component_id,subtitle:'Separados à mão'});
 assert.equal((await saveFeaturedOffers(env,{page_id:pageId,component_id:grade.component_id,layout:'band'})).subtitle,'Separados à mão');
 assert.equal((await saveFeaturedOffers(env,{page_id:pageId,component_id:grade.component_id,subtitle:''})).subtitle,'');

 // Valor inválido não grava nada, e a mensagem lista as opções.
 await assert.rejects(saveFeaturedOffers(env,{page_id:pageId,component_id:grade.component_id,layout:'carrossel'}),/cards, highlight, grid, ranking, single, band/);
 assert.equal(JSON.parse(catalog.prepare('SELECT config FROM special_components WHERE id=?').get(grade.component_id).config).layout,'band');
 // Criar sem título ou sem ofertas continua recusado.
 await assert.rejects(saveFeaturedOffers(env,{page_id:pageId,layout:'grid',offers:[{publication:'caderno-123'}]}),/title/i);
 await assert.rejects(saveFeaturedOffers(env,{page_id:pageId,title:'Sem ofertas'}),/1 a 12 ofertas/);

 // A diagramação também volta na consulta da página.
 const depois=await getSpecial(env,{page_id:pageId});
 assert.equal(depois.components.find(c=>c.component_id===grade.component_id).layout,'band');
 assert.equal(depois.components.find(c=>c.component_id===padrao.component_id).layout,'cards');
});

test('publica e despublica uma página que já existe, com as conferências do editor',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,args), pageId=page.page_id;
 assert.equal(page.status,'draft');

 const publicada=await publishSpecialPage(env,{page_id:pageId,status:'published'});
 assert.equal(publicada.status,'published');
 assert.equal(publicada.changed,true);
 assert.equal(publicada.items,1);
 assert.equal(publicada.preview_url,null);
 assert.match(publicada.url,/\/especiais\/volta-as-aulas$/);
 const gravada=catalog.prepare('SELECT status,published_at,updated_at FROM special_pages WHERE id=?').get(pageId);
 assert.equal(gravada.status,'published');
 assert.equal(gravada.published_at,publicada.published_at);

 // Pedir de novo o mesmo status não grava nada.
 const denovo=await publishSpecialPage(env,{slug:'volta-as-aulas',status:'published'});
 assert.equal(denovo.changed,false);
 assert.equal(catalog.prepare('SELECT updated_at FROM special_pages WHERE id=?').get(pageId).updated_at,gravada.updated_at);

 // Voltar para rascunho devolve o link de prévia e preserva a data da primeira publicação.
 const rascunho=await publishSpecialPage(env,{page_id:pageId,status:'draft'});
 assert.equal(rascunho.status,'draft');
 assert.match(rascunho.preview_url,/previa=/);
 assert.equal(rascunho.url,null);
 assert.equal(catalog.prepare('SELECT published_at FROM special_pages WHERE id=?').get(pageId).published_at,gravada.published_at);
 // Publicar de novo mantém o published_at original.
 assert.equal((await publishSpecialPage(env,{page_id:pageId,status:'published'})).published_at,gravada.published_at);

 // Sem item nenhum, publicar é recusado e a página continua como estava.
 await publishSpecialPage(env,{page_id:pageId,status:'draft'});
 catalog.prepare('DELETE FROM special_components WHERE page_id=?').run(pageId);
 await assert.rejects(publishSpecialPage(env,{page_id:pageId,status:'published'}),/Adicione ao menos 1 item/);
 assert.equal(catalog.prepare('SELECT status FROM special_pages WHERE id=?').get(pageId).status,'draft');

 // Entradas inválidas.
 await assert.rejects(publishSpecialPage(env,{page_id:pageId,status:'publicada'}),/published ou draft/);
 await assert.rejects(publishSpecialPage(env,{page_id:9999,status:'draft'}),/não encontrada/);
 await assert.rejects(publishSpecialPage(env,{page_id:pageId,status:'draft',expected_updated_at:'2020-01-01T00:00:00.000Z'}),/expected_updated_at/);
});


// Tags e categorias para o componente dinâmico (a base de `setup` não tem taxonomia).
function dynamicSetup(){
 const x=setup(), db=x.catalog;
 db.exec(`CREATE TABLE tags(id INTEGER PRIMARY KEY,slug TEXT UNIQUE,name TEXT,deleted_at TEXT);
 CREATE TABLE catalog_tag_counts(tag_id INTEGER PRIMARY KEY,total_products INTEGER);
 CREATE TABLE product_tags(product_id TEXT,tag_id INTEGER,PRIMARY KEY(product_id,tag_id));
 CREATE INDEX idx_product_tags_tag ON product_tags(tag_id,product_id);
 CREATE TABLE categories(id INTEGER PRIMARY KEY,slug TEXT UNIQUE,name TEXT,deleted_at TEXT);
 CREATE TABLE product_categories(product_id TEXT,category_id INTEGER,PRIMARY KEY(product_id,category_id));
 INSERT INTO tags VALUES(1,'escolar','Escolar',NULL),(2,'infantil','Infantil',NULL);
 INSERT INTO catalog_tag_counts VALUES(1,40),(2,900);
 INSERT INTO product_tags VALUES('p1',1),('p2',1),('p2',2);
 ALTER TABLE products ADD COLUMN discount_percentage REAL;
 UPDATE products SET discount_percentage=0.3;
 INSERT INTO categories VALUES(10,'papelaria','Papelaria',NULL);
 INSERT INTO product_categories VALUES('p1',10),('p2',10);`);
 return x;
}

test('ofertas dinâmicas por MCP: criar, editar, limpar filtro e remover',async()=>{
 const {env,catalog}=dynamicSetup();
 const page=await createSpecial(env,args), pageId=page.page_id;

 // Criar exige título e ao menos um filtro.
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,title:'Sem filtro'}),/ao menos um filtro/);
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,term:'caderno'}),/título/);
 // Slug inexistente não grava nada.
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,title:'T',tags:['nao-existe']}),/Tag não encontrada: nao-existe/);
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,title:'T',category:'nao-existe'}),/Categoria não encontrada/);
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,title:'T',term:'caderno',layout:'carrossel'}),/cards, highlight, grid, ranking, single, band/);
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,title:'T',term:'caderno',sort:'aleatorio'}),/recent, discount, price/);
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,title:'T',term:'caderno',limit:99}),/1 a 12/);
 assert.equal(catalog.prepare("SELECT COUNT(*) n FROM special_components WHERE type='dynamic_offers'").get().n,0);

 const criado=await saveDynamicOffers(env,{page_id:pageId,title:'Mais ofertas',subtitle:'Atualizadas ao longo do dia',term:'caderno',tags:['escolar'],category:'papelaria',sort:'discount',limit:4,layout:'cards'});
 assert.equal(criado.created,true);
 assert.deepEqual(criado.filter,{term:'caderno',tags:['escolar'],tags_mode:'any',category:'papelaria'});
 assert.equal(criado.limit,4);
 assert.match(criado.filter_description,/termo "caderno"/);

 // Editar só a diagramação mantém o resto.
 const trocado=await saveDynamicOffers(env,{page_id:pageId,component_id:criado.component_id,layout:'ranking'});
 assert.equal(trocado.layout,'ranking');
 assert.deepEqual(trocado.filter,criado.filter);
 assert.equal(trocado.title,'Mais ofertas');
 assert.equal(trocado.created,false);

 // Limpar um filtro de cada vez; limpar todos é recusado.
 const semTermo=await saveDynamicOffers(env,{page_id:pageId,component_id:criado.component_id,term:''});
 assert.equal(semTermo.filter.term,'');
 assert.deepEqual(semTermo.filter.tags,['escolar']);
 const semTags=await saveDynamicOffers(env,{page_id:pageId,component_id:criado.component_id,tags:[]});
 assert.deepEqual(semTags.filter.tags,[]);
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,component_id:criado.component_id,category:''}),/ao menos um filtro/);
 assert.equal(JSON.parse(catalog.prepare('SELECT config FROM special_components WHERE id=?').get(criado.component_id).config).filter.category,'papelaria');

 // Edição concorrente e componente de outro tipo.
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,component_id:criado.component_id,term:'caneta',expected_updated_at:'2020-01-01T00:00:00.000Z'}),/expected_updated_at/);
 const lista=(await getSpecial(env,{page_id:pageId})).components.find(c=>c.type==='shopping_list');
 await assert.rejects(saveDynamicOffers(env,{page_id:pageId,component_id:lista.component_id,term:'caneta'}),/é do tipo "shopping_list"/);

 // obter_pagina_especial devolve a config, sem consultar ofertas.
 const detalhe=(await getSpecial(env,{page_id:pageId})).components.find(c=>c.type==='dynamic_offers');
 assert.equal(detalhe.sort,'discount');
 assert.equal(detalhe.filter.category,'papelaria');

 // Remover exige force, porque guarda configuração.
 await assert.rejects(removeSpecialComponent(env,{page_id:pageId,component_id:criado.component_id}),/filtro configurado/);
 const removido=await removeSpecialComponent(env,{page_id:pageId,component_id:criado.component_id,force:true});
 assert.equal(removido.removed.type,'dynamic_offers');
 assert.equal(catalog.prepare("SELECT COUNT(*) n FROM special_components WHERE type='dynamic_offers'").get().n,0);
});

test('página só com ofertas dinâmicas publica, e buscar_tags_categorias acha o slug',async()=>{
 const {env,catalog}=dynamicSetup();
 const page=await createSpecial(env,args), pageId=page.page_id;
 catalog.prepare("DELETE FROM special_components WHERE page_id=?").run(pageId);
 await assert.rejects(publishSpecialPage(env,{page_id:pageId,status:'published'}),/Adicione ao menos 1 item/);
 await saveDynamicOffers(env,{page_id:pageId,title:'Mais ofertas',tags:['escolar']});
 const publicada=await publishSpecialPage(env,{page_id:pageId,status:'published'});
 assert.equal(publicada.status,'published');
 assert.equal(publicada.items,1);

 const tags=await findTaxonomy(env,{q:'escol',type:'tag'});
 assert.equal(tags.results[0].slug,'escolar');
 assert.equal(tags.results[0].type,'tag');
 const ambos=await findTaxonomy(env,{q:'papel'});
 assert.ok(ambos.results.some(r=>r.type==='category' && r.slug==='papelaria'));
 await assert.rejects(findTaxonomy(env,{q:'x',type:'cor'}),/tag, category ou both/);
});

test('remoção de componente exige confirmação, renumera e recusa alvo de outra página',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,args), pageId=page.page_id;
 const outra=await createSpecial(env,{...args,slug:'outra-pagina'});
 const vitrine=await saveFeaturedOffers(env,{page_id:pageId,title:'Escolhas',offers:[{publication:'caneta-456'}]});
 const lista=(await getSpecial(env,{page_id:pageId})).components.find(c=>c.type==='shopping_list');
 // Componente com conteúdo não sai sem force, e a recusa não grava nada.
 await assert.rejects(removeSpecialComponent(env,{page_id:pageId,component_id:lista.component_id}),/force=true/);
 assert.equal(catalog.prepare('SELECT COUNT(*) n FROM special_components WHERE page_id=?').get(pageId).n,2);
 await assert.rejects(removeSpecialComponent(env,{page_id:pageId,component_id:vitrine.component_id,force:true,expected_updated_at:'2020-01-01T00:00:00.000Z'}),/expected_updated_at/);
 // Alvo de outra página, inexistente ou inválido: a mensagem diz o que houve e nada é removido.
 const daOutra=await saveFeaturedOffers(env,{page_id:outra.page_id,title:'Outra',offers:[{publication:'caderno-123'}]});
 await assert.rejects(removeSpecialComponent(env,{page_id:pageId,component_id:daOutra.component_id,force:true}),new RegExp(`pertence à página ${outra.page_id}`));
 await assert.rejects(removeSpecialComponent(env,{page_id:pageId,component_id:9999,force:true}),/não encontrado/);
 await assert.rejects(removeSpecialComponent(env,{page_id:pageId,component_id:0}),/identificador válido/);
 assert.equal(catalog.prepare('SELECT COUNT(*) n FROM special_components').get().n,4);

 const removed=await removeSpecialComponent(env,{page_id:pageId,component_id:vitrine.component_id,force:true});
 assert.equal(removed.removed.type,'featured_offers');
 assert.equal(removed.removed.offers,1);
 assert.deepEqual(removed.components.map(c=>[c.component_id,c.position]),[[lista.component_id,0]]);
 assert.equal(removed.warning,null);
 assert.equal(catalog.prepare('SELECT COUNT(*) n FROM special_components WHERE page_id=?').get(pageId).n,1);
 assert.equal(catalog.prepare('SELECT updated_at FROM special_pages WHERE id=?').get(pageId).updated_at,removed.updated_at);
});
test('componente vazio sai sem force e página publicada avisa quando fica sem item',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,{...args,publish:true}), pageId=page.page_id;
 catalog.prepare('INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(pageId,'featured_offers',1,'{"title":"","subtitle":"","offers":[]}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
 const vazio=(await getSpecial(env,{page_id:pageId})).components.find(c=>c.type==='featured_offers');
 const semForce=await removeSpecialComponent(env,{page_id:pageId,component_id:vazio.component_id});
 assert.equal(semForce.warning,null);
 assert.equal(semForce.components.length,1);
 const lista=semForce.components[0];
 const ultimo=await removeSpecialComponent(env,{page_id:pageId,component_id:lista.component_id,force:true});
 assert.deepEqual(ultimo.components,[]);
 assert.match(ultimo.warning,/sem nenhum item/);
 assert.equal(catalog.prepare('SELECT COUNT(*) n FROM special_components WHERE page_id=?').get(pageId).n,0);
});
test('busca de publicações reutiliza filtros e devolve estado e data',async()=>{const {env}=setup();const result=await searchSpecialOffers(env,{q:'caderno',store:'Amazon',limit:20});assert.equal(result.results[0].slug,'caderno-123');assert.equal(result.results[0].store,'Amazon');assert.equal(result.results[0].price,20);assert.ok(result.results[0].state);assert.ok(result.results[0].publish_on);assert.equal((await searchSpecialOffers(env,{q:'caderno',store:'Outra'})).results.length,0);await assert.rejects(searchSpecialOffers(env,{q:'abc',limit:21}),/20/)});
test('somente imagem aceita requisição acima de 128KB, com limite geral de 750KB',async()=>{const {env}=setup();const token=await key(env);const call=(name,payload)=>send(env,token,{jsonrpc:'2.0',id:12,method:'tools/call',params:{name,arguments:payload}});let r=await call('buscar_publicacoes',{q:'x'.repeat(140000)});assert.equal(r.status,413);r=await call('enviar_imagem_especial',{page_id:99,kind:'hero',content:png(1200,700,140000)});assert.equal(r.status,200);assert.equal((await r.json()).result.isError,true);r=await call('enviar_imagem_especial',{page_id:99,kind:'hero',content:'A'.repeat(800000)});assert.equal(r.status,413);const noauth=await send(env,'',{jsonrpc:'2.0',id:13,method:'tools/call',params:{name:'obter_pagina_especial',arguments:{}}});assert.equal(noauth.status,401)});
test('tools/list identifica ferramentas de leitura',async()=>{const {env}=setup();const token=await key(env);const r=await send(env,token,{jsonrpc:'2.0',id:14,method:'tools/list'});const tools=(await r.json()).result.tools;assert.equal(tools.find(t=>t.name==='obter_pagina_especial').annotations.readOnlyHint,true);assert.equal(tools.find(t=>t.name==='buscar_publicacoes').annotations.readOnlyHint,true)});
test('página vazia recebe lista automaticamente ao salvar nota ou primeiro item',async()=>{const {env,catalog}=setup();const p=await createSpecial(env,args);catalog.prepare('DELETE FROM special_components WHERE page_id=?').run(p.page_id);await updateSpecial(env,{page_id:p.page_id,note:'Nota inicial'});let detail=await getSpecial(env,{page_id:p.page_id});assert.equal(detail.note,'Nota inicial');assert.deepEqual(detail.groups,[]);catalog.prepare('DELETE FROM special_components WHERE page_id=?').run(p.page_id);const item=await saveSpecialItem(env,{page_id:p.page_id,group_name:'Novos',name:'Lápis',description:''});detail=await getSpecial(env,{page_id:p.page_id});assert.equal(detail.groups[0].items[0].id,item.item_id);assert.equal(detail.groups[0].items[0].publication,null)});
test('envio MCP aceita imagem de 500 KiB sem ampliar limite das demais ferramentas',async()=>{const {env}=setup();const token=await key(env);const page=await createSpecial(env,args);const r=await send(env,token,{jsonrpc:'2.0',id:30,method:'tools/call',params:{name:'enviar_imagem_especial',arguments:{page_id:page.page_id,kind:'hero',content:png(1200,700,500*1024)}}});assert.equal(r.status,200);const result=await r.json();assert.equal(result.result.structuredContent.size,500*1024)});

test('adiciona várias publicações ao grupo e ignora as já vinculadas',async()=>{const {env,catalog}=setup();const page=await createSpecial(env,args);const c=catalog.prepare('SELECT id,config FROM special_components').get();const group=JSON.parse(c.config).groups[0];const form=new URLSearchParams({acao:'itens-adicionar-publicacoes',component_id:String(c.id),group_id:group.id,product_ids:JSON.stringify(['p1','p2'])});const response=await specials(new Request(`https://manager.descontobom.com/especiais/${page.page_id}`,{method:'POST',headers:{Origin:'https://manager.descontobom.com','Content-Type':'application/x-www-form-urlencoded'},body:form}),env,{});assert.equal(response.status,303);assert.match(response.headers.get('location'),/adicionados=1&existentes=1/);const updated=JSON.parse(catalog.prepare('SELECT config FROM special_components').get().config);assert.deepEqual(updated.groups[0].items.map(i=>i.product_id),['p1','p2']);assert.equal(updated.groups[0].items[1].name,'Caneta azul')});
test('seleção adulterada não altera o grupo e script da janela é válido',async()=>{const {env,catalog}=setup();const page=await createSpecial(env,args);const c=catalog.prepare('SELECT id,config FROM special_components').get();const group=JSON.parse(c.config).groups[0];const form=new URLSearchParams({acao:'itens-adicionar-publicacoes',component_id:String(c.id),group_id:group.id,product_ids:JSON.stringify(['p2','inexistente'])});const response=await specials(new Request(`https://manager.descontobom.com/especiais/${page.page_id}`,{method:'POST',headers:{Origin:'https://manager.descontobom.com','Content-Type':'application/x-www-form-urlencoded'},body:form}),env,{});assert.equal(response.status,409);assert.equal(catalog.prepare('SELECT config FROM special_components').get().config,c.config);assert.doesNotThrow(()=>new Function(specialsEditorScript))});
test('busca indexada localiza nomes e links longos de publicação',async()=>{const {env,catalog}=setup();const search=await searchSpecialOffers(env,{q:'CADER'});assert.equal(search.results[0].product_id,'p1');const slug='um-produto-'+('a'.repeat(90));catalog.prepare('UPDATE catalog_latest SET slug=? WHERE product_id=?').run(slug,'p1');const res=await specials(new Request('https://manager.descontobom.com/especiais/1/buscar?q='+encodeURIComponent('https://descontobom.com/promocao/'+slug)),env,{});assert.equal((await res.json()).results[0].product_id,'p1')});

function catalogSearchSetup(){
 const x=setup(),db=x.catalog;
 db.exec(`CREATE INDEX idx_catalog_latest_date ON catalog_latest(publish_on DESC,publishing_id DESC);
 CREATE INDEX idx_catalog_latest_status_date ON catalog_latest(offer_status,publish_on DESC,publishing_id DESC);
 CREATE TABLE categories(id INTEGER PRIMARY KEY,slug TEXT UNIQUE,deleted_at TEXT);
 CREATE TABLE product_categories(product_id TEXT,category_id INTEGER,PRIMARY KEY(product_id,category_id));
 CREATE TABLE catalog_category_listing(category_id INTEGER,product_id TEXT,publishing_id INTEGER,publish_on TEXT,offer_status TEXT,PRIMARY KEY(category_id,product_id));
 CREATE INDEX idx_category_listing_date ON catalog_category_listing(category_id,publish_on DESC,publishing_id DESC);
 CREATE INDEX idx_category_listing_status_date ON catalog_category_listing(category_id,offer_status,publish_on DESC,publishing_id DESC);
 CREATE TABLE tags(id INTEGER PRIMARY KEY,slug TEXT UNIQUE,deleted_at TEXT);
 CREATE TABLE catalog_tag_counts(tag_id INTEGER PRIMARY KEY,total_products INTEGER);
 CREATE TABLE product_tags(product_id TEXT,tag_id INTEGER,PRIMARY KEY(product_id,tag_id));
 CREATE INDEX idx_product_tags_tag ON product_tags(tag_id,product_id);
 INSERT INTO categories VALUES(10,'papelaria',NULL),(11,'eletronicos',NULL),(12,'removida','2026');
 INSERT INTO product_categories VALUES('p1',10),('p2',10);
 INSERT INTO catalog_category_listing SELECT 10,product_id,publishing_id,publish_on,offer_status FROM catalog_latest;
 INSERT INTO tags VALUES(1,'escolar',NULL),(2,'azul',NULL),(3,'removida','2026');
 INSERT INTO catalog_tag_counts VALUES(1,2),(2,1);
 INSERT INTO product_tags VALUES('p1',1),('p2',1),('p2',2);
 UPDATE publishings SET last_checked_at='2026-12-20T00:00:00Z';
 UPDATE catalog_latest SET offer_status='expired' WHERE product_id='p1';
 UPDATE catalog_category_listing SET offer_status='expired' WHERE product_id='p1';`);
 return x;
}
test('MCP busca catálogo com filtros combinados, tags cumulativas e status gravado',async()=>{
 const {env,catalog}=catalogSearchSetup();
 assert.deepEqual((await searchCatalogPublications(env,{q:'CANET',category:'papelaria',tags:['escolar','azul'],status:'active'})).results.map(r=>r.product_id),['p2']);
 assert.deepEqual((await searchCatalogPublications(env,{category:10,status:'expired'})).results.map(r=>r.product_id),['p1']);
 assert.deepEqual((await searchCatalogPublications(env,{tags:['escolar','azul']})).results.map(r=>r.product_id),['p2']);
 catalog.prepare('UPDATE catalog_tag_counts SET total_products=400 WHERE tag_id=1').run();
 assert.deepEqual((await searchCatalogPublications(env,{tags:['escolar'],status:'active'})).results.map(r=>r.product_id),['p2']);
 assert.deepEqual((await searchCatalogPublications(env,{q:'CADERNO',status:'expired'})).results.map(r=>r.product_id),['p1']);
 assert.deepEqual((await searchCatalogPublications(env,{tags:['inexistente']})).results,[]);
 assert.deepEqual((await searchCatalogPublications(env,{category:'removida'})).results,[]);
 assert.deepEqual((await searchCatalogPublications(env,{tags:['removida']})).results,[]);
 await assert.rejects(searchCatalogPublications(env,{q:'x'}));
 await assert.rejects(searchCatalogPublications(env,{status:'ativo'}));
 await assert.rejects(searchCatalogPublications(env,{tags:['escolar\" OR *']}));
});
test('MCP pagina catálogo por data e id sem repetir itens e mantém autenticação',async()=>{
 const {env}=catalogSearchSetup();
 const first=await searchCatalogPublications(env,{limit:1});
 assert.equal(first.results[0].product_id,'p2');assert.ok(first.next_cursor);
 const second=await searchCatalogPublications(env,{limit:1,cursor:first.next_cursor});
 assert.equal(second.results[0].product_id,'p1');assert.equal(second.next_cursor,null);
 await assert.rejects(searchCatalogPublications(env,{cursor:'inválido'}));
 const token=await key(env);
 const r=await send(env,token,{jsonrpc:'2.0',id:55,method:'tools/call',params:{name:'buscar_publicacoes_catalogo',arguments:{category:'papelaria',tags:['azul']}}});
 assert.equal((await r.json()).result.structuredContent.results[0].product_id,'p2');
 const noauth=await send(env,'',{jsonrpc:'2.0',id:56,method:'tools/call',params:{name:'buscar_publicacoes_catalogo',arguments:{}}});assert.equal(noauth.status,401);
 const list=await send(env,token,{jsonrpc:'2.0',id:57,method:'tools/list'});assert.equal((await list.json()).result.tools.find(t=>t.name==='buscar_publicacoes_catalogo').annotations.readOnlyHint,true);
});
test('MCP usa a ordem por data também para prefixos de busca muito comuns',async()=>{
 const {env,catalog}=catalogSearchSetup();
 const insert=catalog.prepare('INSERT INTO products_fts(rowid,name) VALUES(?,?)');
 for(let i=100;i<405;i++)insert.run(i,'Caneta');
 const result=await searchCatalogPublications(env,{q:'caneta',limit:1});
 assert.equal(result.results[0].product_id,'p2');
 assert.equal(result.next_cursor,null);
});
test('paginação inclui publicações com data nula após as demais',async()=>{
 const {env,catalog}=catalogSearchSetup();
 catalog.prepare("UPDATE catalog_latest SET publish_on=NULL WHERE product_id='p1'").run();
 const first=await searchCatalogPublications(env,{limit:1});
 assert.equal(first.results[0].product_id,'p2');assert.ok(first.next_cursor);
 const next=await searchCatalogPublications(env,{limit:1,cursor:first.next_cursor});
 assert.equal(next.results[0].product_id,'p1');assert.equal(next.next_cursor,null);
});

// --- Home /especiais: seção, "Em alta agora" e card ---

// Espalhado num objeto comum: node:sqlite devolve linhas sem protótipo, que deepEqual recusa.
const homeRow=(catalog,id)=>({...catalog.prepare('SELECT label,list_section,list_rank,card_title,card_note,card_image_url,listed FROM special_pages WHERE id=?').get(id)});

test('cria página com os campos da home e devolve todos eles na consulta',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,{...args,list_section:'school',list_rank:1,card_title:'Colégio Santo Agostinho',card_note:'1º ao 6º ano'});
 assert.deepEqual(homeRow(catalog,page.page_id),{label:'Especial',list_section:'school',list_rank:1,card_title:'Colégio Santo Agostinho',card_note:'1º ao 6º ano',card_image_url:null,listed:1});
 // Sem os campos, a página nasce listada, sem posição em "Em alta" e sem seção (o site lê como "Por tema").
 const simples=await createSpecial(env,{...args,slug:'sem-home'});
 assert.deepEqual(homeRow(catalog,simples.page_id),{label:'Especial',list_section:null,list_rank:null,card_title:null,card_note:null,card_image_url:null,listed:1});
 const detalhe=await getSpecial(env,{page_id:page.page_id});
 assert.deepEqual([detalhe.list_section,detalhe.list_rank,detalhe.card_title,detalhe.card_note,detalhe.card_image_url,detalhe.listed],['school',1,'Colégio Santo Agostinho','1º ao 6º ano',null,1]);
});

test('editar um campo da home mantém os outros; list_rank null tira de "Em alta"',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,{...args,list_section:'school',list_rank:2,card_title:'Colégio',card_note:'1º ao 6º ano'});
 await updateSpecial(env,{page_id:page.page_id,card_note:'1º ao 9º ano'});
 assert.deepEqual(homeRow(catalog,page.page_id),{label:'Especial',list_section:'school',list_rank:2,card_title:'Colégio',card_note:'1º ao 9º ano',card_image_url:null,listed:1});
 // Texto vazio limpa só aquele campo.
 await updateSpecial(env,{page_id:page.page_id,card_note:''});
 assert.equal(homeRow(catalog,page.page_id).card_note,null);
 assert.equal(homeRow(catalog,page.page_id).card_title,'Colégio');
 // null sai de "Em alta agora" sem mexer na seção; listed 0 tira a página da home.
 await updateSpecial(env,{page_id:page.page_id,list_rank:null});
 assert.deepEqual([homeRow(catalog,page.page_id).list_rank,homeRow(catalog,page.page_id).list_section],[null,'school']);
 await updateSpecial(env,{page_id:page.page_id,listed:0,list_section:'date'});
 assert.deepEqual([homeRow(catalog,page.page_id).listed,homeRow(catalog,page.page_id).list_section],[0,'date']);
 await updateSpecial(env,{page_id:page.page_id,listed:1});
 assert.equal(homeRow(catalog,page.page_id).listed,1);
});

test('valor inválido da home é recusado com as opções e não grava nada',async()=>{
 const {env,catalog}=setup();
 const page=await createSpecial(env,{...args,list_section:'theme',list_rank:3,card_title:'Volta'});
 const antes=homeRow(catalog,page.page_id);
 const recusa=async(campos,mensagem)=>{
  // `label` acompanha cada tentativa: se algo fosse gravado, ele apareceria no banco.
  await assert.rejects(updateSpecial(env,{page_id:page.page_id,label:'Não deve entrar',...campos}),mensagem);
  assert.deepEqual(homeRow(catalog,page.page_id),antes);
 };
 await recusa({list_section:'colegios'},/school \(Colégios\), date \(Datas e presentes\), theme \(Por tema\)/);
 await recusa({list_section:null},/list_section/);
 await recusa({list_rank:0},/1 \(destaque\), 2 ou 3/);
 await recusa({list_rank:4},/1 \(destaque\), 2 ou 3/);
 await recusa({list_rank:'1'},/list_rank/);
 await recusa({listed:2},/listed deve ser 1/);
 await recusa({listed:true},/listed deve ser 1/);
 await recusa({card_title:'x'.repeat(41)},/card_title deve ter no máximo 40/);
 await recusa({card_note:'y'.repeat(41)},/card_note deve ter no máximo 40/);
 // Na criação é igual: nada é gravado.
 await assert.rejects(createSpecial(env,{...args,slug:'outra',list_section:'escola'}),/school \(Colégios\)/);
 await assert.rejects(createSpecial(env,{...args,slug:'outra',list_rank:9}),/1 \(destaque\), 2 ou 3/);
 assert.equal(catalog.prepare('SELECT COUNT(*) n FROM special_pages').get().n,1);
});

test('imagem do card vai para o R2 e grava card_image_url',async()=>{
 const {env,catalog,files}=setup();
 const page=await createSpecial(env,args);
 const card=await uploadSpecialImage(env,{page_id:page.page_id,kind:'card',content:png(480,480)});
 assert.deepEqual([card.kind,card.width,card.height,card.tipo],['card',480,480,'foto']);
 assert.match(card.url,/^\/midia\/especiais\/.+-card-foto-[0-9a-f]+\.png$/);
 assert.equal(homeRow(catalog,page.page_id).card_image_url,card.url);
 assert.equal(files.size,1);
 // As mesmas conferências do editor, e alt continua só para hero.
 await assert.rejects(uploadSpecialImage(env,{page_id:page.page_id,kind:'card',content:png(300,300)}),/480×480/);
 await assert.rejects(uploadSpecialImage(env,{page_id:page.page_id,kind:'card',content:png(480,480,41*1024)}),/40 KB/);
 await assert.rejects(uploadSpecialImage(env,{page_id:page.page_id,kind:'card',content:png(480,480),alt:'Mochila'}),/alt/);
 await assert.rejects(uploadSpecialImage(env,{page_id:page.page_id,kind:'capa',content:png(480,480)}),/hero, og, card/);
 assert.equal(files.size,1);
});

test('editor salva os campos da home e avisa quando a posição em "Em alta" já é de outra página',async()=>{
 const {env,catalog}=setup();
 const natal=await createSpecial(env,{...args,slug:'natal',title:'Natal',publish:true,list_rank:1,card_title:'Natal sem susto'});
 const escola=await createSpecial(env,{...args,slug:'volta',title:'Volta'});
 const form=new URLSearchParams({acao:'salvar',title:'Volta às aulas',slug:'volta',description:'Lista do ano',list_section:'school',list_rank:'1',card_title:'Colégio Santo Agostinho',card_note:'1º ao 6º ano',listed:'1'});
 const salvo=await specials(new Request(`https://manager.descontobom.com/especiais/${escola.page_id}`,{method:'POST',headers:{Origin:'https://manager.descontobom.com','Content-Type':'application/x-www-form-urlencoded'},body:form}),env,{});
 // A posição repetida é aviso, não erro: a gravação acontece.
 assert.equal(salvo.status,303);
 assert.deepEqual(homeRow(catalog,escola.page_id),{label:null,list_section:'school',list_rank:1,card_title:'Colégio Santo Agostinho',card_note:'1º ao 6º ano',card_image_url:null,listed:1});

 const editor=await (await specials(new Request(`https://manager.descontobom.com/especiais/${escola.page_id}`),env,{})).text();
 assert.match(editor,/já é de “Natal sem susto”/);
 assert.match(editor,/Na página Especiais/);
 assert.match(editor,/Prévia do card/);
 // A página que ocupa a posição não vê aviso nenhum (ela é a dona do lugar).
 const dona=await (await specials(new Request(`https://manager.descontobom.com/especiais/${natal.page_id}`),env,{})).text();
 assert.doesNotMatch(dona,/já é de/);

 // Sem marcar "Mostrar na página", a página sai da home e some da disputa por "Em alta".
 form.delete('listed');
 await specials(new Request(`https://manager.descontobom.com/especiais/${escola.page_id}`,{method:'POST',headers:{Origin:'https://manager.descontobom.com','Content-Type':'application/x-www-form-urlencoded'},body:form}),env,{});
 assert.equal(homeRow(catalog,escola.page_id).listed,0);

 // A listagem mostra a seção e quem está em "Em alta".
 const lista=await (await specials(new Request('https://manager.descontobom.com/especiais'),env,{})).text();
 assert.match(lista,/Fora da página Especiais/);
 assert.match(lista,/Em alta · Destaque/);
 assert.match(lista,/Por tema/);
});
