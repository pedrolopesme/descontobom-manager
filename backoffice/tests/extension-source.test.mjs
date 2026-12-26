import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const read=async n=>compile(await readFile(new URL('../src/'+n+'.ts',import.meta.url),'utf8'));
const admin=uri(await read('admin')),cryptoModule=uri(await read('crypto'));
const uploadModule=uri((await read('upload')).replace("'./crypto.ts'",JSON.stringify(cryptoModule)));
const extensionSource=await import(uri((await read('extension-source')).replace("'./admin'",JSON.stringify(admin)).replace("'./crypto'",JSON.stringify(cryptoModule)).replace("'./upload'",JSON.stringify(uploadModule)).replace("import qrcode from 'qrcode-generator';","const qrcode=()=>({addData(){},make(){},createSvgTag:()=>'<svg></svg>'});")));
const {spiderExtensionStatus,extensionCapture,extensionSubmissions,extensionSourcePage,parseCaptureBody,validCaptureUrl,pngBytesFromDataUrl,imageBytesFromDataUrl}=extensionSource;

function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
  CREATE TABLE spiders(id TEXT PRIMARY KEY,key_hash TEXT,enabled INTEGER);
  CREATE TABLE extensions(id TEXT PRIMARY KEY,name TEXT,key_hash TEXT UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT,last_seen TEXT);
  CREATE TABLE extension_keys(extension_id TEXT PRIMARY KEY,encrypted_key TEXT NOT NULL);
  CREATE TABLE discount_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,extension_id TEXT NOT NULL,url TEXT NOT NULL,opengraph TEXT NOT NULL DEFAULT '{}',html_key TEXT,screenshot_key TEXT,image_key TEXT,page_title TEXT,affiliate_url TEXT,status TEXT NOT NULL DEFAULT 'pending',lease_token TEXT,lease_until TEXT,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,site_url TEXT,created_at TEXT NOT NULL,completed_at TEXT);
  CREATE UNIQUE INDEX active_url ON discount_queue(url) WHERE status IN ('pending','leased');
  CREATE TABLE telegram_source_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,chat_id TEXT NOT NULL,message_id INTEGER NOT NULL,url TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',lease_token TEXT,lease_spider TEXT,lease_until TEXT,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,completed_at TEXT,UNIQUE(chat_id,message_id,url));
  CREATE UNIQUE INDEX idx_telegram_source_pending_url ON telegram_source_queue(url) WHERE status IN ('pending','leased');
  CREATE TABLE telegram_source_notices(queue_id INTEGER PRIMARY KEY,status TEXT NOT NULL,site_url TEXT NOT NULL DEFAULT '',error TEXT);
 `);
 const db={prepare(query){return {args:[],bind(...args){this.args=args;return this},async first(){return sql.prepare(query).get(...this.args)??null},async run(){const r=sql.prepare(query).run(...this.args);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}},async all(){return {results:sql.prepare(query).all(...this.args)}}}},async batch(stmts){const out=[];for(const s of stmts)out.push(await s.run());return out}};
 return {sql,db};
}

const hash=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
const extKey='12345678-1234-4123-8123-abcdef012345';
const png='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0]).toString('base64');
const jpeg='data:image/jpeg;base64,'+Buffer.from([0xff,0xd8,0xff,0,0,0]).toString('base64');

async function setupExtension(sql,{enabled=1}={}){
 sql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,?,?)').run('ext-1','Notebook do João',await hash(extKey),enabled,new Date().toISOString());
}
function captureReq(body,key=extKey){return new Request('https://manager.example/api/extension/capture',{method:'POST',headers:{'x-api-key':key,'Content-Type':'application/json'},body:JSON.stringify(body)})}

function encryptionKey(){
 return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
}

test('valida o corpo do envio: URL, limites de tamanho e OpenGraph', () => {
 assert.equal(parseCaptureBody(null),null);
 assert.equal(parseCaptureBody({url:'javascript:alert(1)'}),null);
 assert.equal(parseCaptureBody({url:'http://127.0.0.1/produto'}),null);
 assert.equal(parseCaptureBody({url:'https://loja.example/p/1',opengraph:{'og:title':'x'.repeat(2001)}}),null);
 assert.equal(parseCaptureBody({url:'https://loja.example/p/1',opengraph:{'bad key':'x'}}),null);
 assert.equal(parseCaptureBody({url:'https://loja.example/p/1',affiliateUrl:'javascript:alert(1)'}),null); // affiliateUrl também precisa ser http(s) válido
 const ok=parseCaptureBody({url:'https://loja.example/p/1',title:' Produto ',html:'<html></html>',opengraph:{'og:title':'Produto','og:price:amount':'199.90'}});
 assert.deepEqual(ok,{url:'https://loja.example/p/1',title:'Produto',html:'<html></html>',screenshot:null,productImage:null,affiliateUrl:null,opengraph:{'og:title':'Produto','og:price:amount':'199.90'}});
 const withAffiliate=parseCaptureBody({url:'https://www.mercadolivre.com.br/p/MLB123',affiliateUrl:'https://meli.la/1o9d2Hj'});
 assert.equal(withAffiliate.affiliateUrl,'https://meli.la/1o9d2Hj');
});

test('valida a assinatura PNG do print', () => {
 assert.equal(pngBytesFromDataUrl('data:image/png;base64,abc!'),null);
 assert.equal(pngBytesFromDataUrl('data:image/jpeg;base64,'+Buffer.from('x').toString('base64')),null);
 assert.ok(pngBytesFromDataUrl(png) instanceof Uint8Array);
});
test('decodifica qualquer data URL de imagem (png/jpeg/webp), diferente do print que exige PNG', () => {
  assert.equal(imageBytesFromDataUrl('nem-data-url', 1000), null);
  assert.equal(imageBytesFromDataUrl('data:image/jpeg;base64,abc!', 1000), null); // base64 inválido
  const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0, 0]).toString('base64');
  assert.ok(imageBytesFromDataUrl(jpeg, 1000) instanceof Uint8Array);
  assert.equal(imageBytesFromDataUrl(jpeg, 2), null); // maior que o limite de bytes
});
test('responde ao preflight CORS e inclui o cabeçalho em toda resposta (fetch do popup é cross-origin)', async () => {
 const {db}=database(); const env={DB:db};
 const preflight=await extensionCapture(new Request('https://manager.example/api/extension/capture',{method:'OPTIONS'}),env);
 assert.equal(preflight.status,204);
 assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),'*');
 assert.match(preflight.headers.get('Access-Control-Allow-Methods')||'',/POST/);
 assert.match((preflight.headers.get('Access-Control-Allow-Headers')||'').toLowerCase(),/x-api-key/);
 const denied=await extensionCapture(captureReq({url:'https://loja.example/p/1'},'00000000-0000-4000-8000-000000000000'),env);
 assert.equal(denied.headers.get('Access-Control-Allow-Origin'),'*');
});

test('aceita um envio autenticado, recusa chave errada e detecta duplicata', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 const body={url:'https://loja.example/p/123',title:'Produto X',html:'<html>produto</html>',screenshot:png,opengraph:{'og:title':'Produto X'}};
 let r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued',id:1});
 r=await extensionCapture(captureReq(body),env); assert.deepEqual(await r.json(),{ok:true,status:'duplicate',id:1});
 r=await extensionCapture(captureReq(body,'00000000-0000-4000-8000-000000000000'),env); assert.equal(r.status,401);
 const row=sql.prepare("SELECT extension_id,url,status,page_title FROM discount_queue WHERE extension_id='ext-1'").get();
 assert.equal(row.url,'https://loja.example/p/123'); assert.equal(row.status,'pending'); assert.equal(row.page_title,'Produto X');
});

test('imagem do produto (buscada pela própria extensão) sobe pro R2 e fica como image_key na fila', async () => {
 const {sql,db}=database(); await setupExtension(sql);
 const put=[]; const env={DB:db,DISCOUNT_UPLOADS:{put:async(key,bytes,opts)=>{put.push({key,bytes,opts})}}};
 const body={url:'https://loja.example/p/456',title:'Produto Y',html:'',screenshot:null,productImage:jpeg,opengraph:{}};
 const r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued',id:1});
 const row=sql.prepare("SELECT image_key FROM discount_queue WHERE url='https://loja.example/p/456'").get();
 assert.match(row.image_key,/^extensoes\/ext-1\/.+\.jpg$/);
 assert.equal(put.length,1); assert.equal(put[0].key,row.image_key); assert.equal(put[0].opts.httpMetadata.contentType,'image/jpeg');
 assert.deepEqual([...put[0].bytes],[0xff,0xd8,0xff,0,0,0]);
});

test('imagem do produto malformada (sem assinatura de imagem reconhecida) não derruba a captura, só fica sem image_key', async () => {
 const {sql,db}=database(); await setupExtension(sql);
 const put=[]; const env={DB:db,DISCOUNT_UPLOADS:{put:async(key,bytes,opts)=>{put.push({key,bytes,opts})}}};
 const lixo='data:image/jpeg;base64,'+Buffer.from([1,2,3,4]).toString('base64'); // base64 válido, mas sem assinatura de imagem nenhuma
 const body={url:'https://loja.example/p/789',title:'Produto Z',html:'',screenshot:null,productImage:lixo,opengraph:{}};
 const r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued',id:1});
 const row=sql.prepare("SELECT image_key FROM discount_queue WHERE url='https://loja.example/p/789'").get();
 assert.equal(row.image_key,null); assert.equal(put.length,0);
});

test('extensão desativada é recusada mesmo com chave correta', async () => {
 const {sql,db}=database(); await setupExtension(sql,{enabled:0}); const env={DB:db};
 const r=await extensionCapture(captureReq({url:'https://loja.example/p/1'}),env);
 assert.equal(r.status,403);
});

test('fila própria (discount_queue), independente do Telegram: a captura nunca grava fora dela', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 await extensionCapture(captureReq({url:'https://loja.example/p/9'}),env);
 const row=sql.prepare("SELECT status FROM discount_queue WHERE url='https://loja.example/p/9'").get();
 assert.equal(row.status,'pending'); // aguarda prepareExtensionOffers (offer-pipeline.ts) processar, sem Spider envolvida
});

test('Mercado Livre vai pra fila do Telegram/Spider quando a extensão não achou o link de afiliado (não logado como afiliado nesse navegador), não pro discount_queue', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 const body={url:'https://produto.mercadolivre.com.br/MLB-123-exemplo',title:'Produto ML',html:'<html></html>',screenshot:png,opengraph:{}};
 let r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued'});
 assert.equal(sql.prepare("SELECT count(*) AS n FROM discount_queue").get().n,0); // nada no discount_queue
 const row=sql.prepare("SELECT chat_id,url,status FROM telegram_source_queue WHERE chat_id='__ext__:ext-1'").get();
 assert.equal(row.url,'https://produto.mercadolivre.com.br/MLB-123-exemplo'); assert.equal(row.status,'pending');
 r=await extensionCapture(captureReq(body),env); assert.deepEqual(await r.json(),{ok:true,status:'duplicate'}); // mesma URL pendente
 // variantes do domínio (www, .com sem .br, encurtador meli.la) também desviam
 for (const url of ['https://www.mercadolivre.com.br/outro-produto','https://mercadolivre.com/MLB-9','https://meli.la/abc123']) {
  await extensionCapture(captureReq({ ...body, url }), env);
 }
 assert.equal(sql.prepare("SELECT count(*) AS n FROM telegram_source_queue WHERE chat_id='__ext__:ext-1'").get().n,4);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM discount_queue").get().n,0);
});

test('Mercado Livre vai pra fila própria (discount_queue) quando a extensão já achou o link de afiliado (clicou em Compartilhar e leu o campo)', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 const body={url:'https://produto.mercadolivre.com.br/MLB-123-exemplo',title:'Produto ML',html:'<html></html>',screenshot:png,opengraph:{},affiliateUrl:'https://meli.la/1o9d2Hj'};
 const r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued',id:1});
 assert.equal(sql.prepare("SELECT count(*) AS n FROM telegram_source_queue").get().n,0); // não foi pra Spider
 const row=sql.prepare("SELECT url,affiliate_url,status FROM discount_queue WHERE extension_id='ext-1'").get();
 assert.equal(row.url,body.url); assert.equal(row.affiliate_url,'https://meli.la/1o9d2Hj'); assert.equal(row.status,'pending');
});

test('affiliateUrl de uma página que não é Mercado Livre é ignorado (só o Mercado Livre monta esse campo de verdade; não confia no que o corpo alega)', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 const body={url:'https://loja.example/p/1',title:'Produto X',html:'<html></html>',screenshot:png,opengraph:{},affiliateUrl:'https://outro-dominio.example/x'};
 const r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200);
 const row=sql.prepare("SELECT affiliate_url FROM discount_queue WHERE url='https://loja.example/p/1'").get();
 assert.equal(row.affiliate_url,null);
});

test('Magazine Luiza vai pra fila própria (discount_queue), igual a qualquer outra loja: o bypass de imagem da extensão resolveu o bloqueio da Akamai', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 const body={url:'https://www.magazineluiza.com.br/cadeira-escritorio/p/ak0c0ah/mo/cdpd/',title:'Cadeira',html:'<html></html>',screenshot:png,opengraph:{}};
 let r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued',id:1});
 assert.equal(sql.prepare("SELECT count(*) AS n FROM telegram_source_queue").get().n,0); // nada no Telegram/Spider
 const row=sql.prepare("SELECT extension_id,url,status,page_title FROM discount_queue WHERE extension_id='ext-1'").get();
 assert.equal(row.url,body.url); assert.equal(row.status,'pending'); assert.equal(row.page_title,'Cadeira');
 r=await extensionCapture(captureReq(body),env); assert.deepEqual(await r.json(),{ok:true,status:'duplicate',id:1}); // mesma URL pendente
 // variantes do domínio (www, apelido magalu.com) também entram na fila própria normalmente
 for (const url of ['https://magazineluiza.com.br/outro-produto','https://www.magalu.com/produto-x']) {
  await extensionCapture(captureReq({ ...body, url }), env);
 }
 assert.equal(sql.prepare("SELECT count(*) AS n FROM discount_queue WHERE extension_id='ext-1'").get().n,3);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM telegram_source_queue").get().n,0);
});

test('lista os envios da extensão com status e link de publicação quando houver (unifica discount_queue e Mercado Livre)', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 await extensionCapture(captureReq({url:'https://loja.example/p/1',title:'Produto A'}),env);
 await extensionCapture(captureReq({url:'https://loja.example/p/2',title:'Produto B'}),env);
 await extensionCapture(captureReq({url:'https://produto.mercadolivre.com.br/MLB-1',title:'Produto ML'}),env);
 sql.prepare("UPDATE discount_queue SET status='done',site_url=? WHERE url='https://loja.example/p/1'").run('https://descontobom.com/promocao/produto-a');
 sql.prepare("INSERT INTO telegram_source_notices(queue_id,status,site_url) SELECT id,'internal',? FROM telegram_source_queue WHERE chat_id='__ext__:ext-1'").run('https://descontobom.com/promocao/produto-ml');
 sql.prepare("UPDATE telegram_source_queue SET status='done' WHERE chat_id='__ext__:ext-1'").run();

 const listReq=(key=extKey)=>new Request('https://manager.example/api/extension/submissions',{method:'GET',headers:{'x-api-key':key}});
 const unauthorized=await extensionSubmissions(listReq('00000000-0000-4000-8000-000000000000'),env); assert.equal(unauthorized.status,401);
 const preflight=await extensionSubmissions(new Request('https://manager.example/api/extension/submissions',{method:'OPTIONS'}),env); assert.equal(preflight.status,204); assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),'*');
 const ok=await extensionSubmissions(listReq(),env); assert.equal(ok.headers.get('Access-Control-Allow-Origin'),'*');
 const {items}=await ok.json();
 assert.equal(items.length,3);
 const ml=items.find(i=>i.url.includes('mercadolivre'));
 assert.ok(ml); assert.equal(ml.status,'done'); assert.equal(ml.site_url,'https://descontobom.com/promocao/produto-ml');
 const a=items.find(i=>i.url==='https://loja.example/p/1'), b=items.find(i=>i.url==='https://loja.example/p/2');
 assert.equal(b.title,'Produto B'); assert.equal(b.status,'pending'); assert.equal(b.site_url,null);
 assert.equal(a.status,'done'); assert.equal(a.site_url,'https://descontobom.com/promocao/produto-a');
});
test('tela de fila mostra itens do Mercado Livre sem botão de tentar de novo (a rota de retry só sabe falar com discount_queue)', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 await extensionCapture(captureReq({url:'https://loja.example/p/falhou'}),env);
 sql.prepare("UPDATE discount_queue SET status='failed',error='deu ruim' WHERE url='https://loja.example/p/falhou'").run();
 const discountId=sql.prepare("SELECT id FROM discount_queue WHERE url='https://loja.example/p/falhou'").get().id;

 await extensionCapture(captureReq({url:'https://produto.mercadolivre.com.br/MLB-falhou'}),env);
 sql.prepare("UPDATE telegram_source_queue SET status='failed',error='sem link de afiliado' WHERE chat_id='__ext__:ext-1'").run();

 const res=await extensionSourcePage(new Request('https://manager.example/fontes/extensao-chrome'),env,{});
 const html=await res.text();
 assert.match(html,new RegExp(`name="id" value="${discountId}"[\\s\\S]{0,40}Tentar novamente`));
 const retryForms=(html.match(/action="\/fontes\/extensao-chrome\/retry"/g)||[]).length;
 assert.equal(retryForms,1); // só o item do discount_queue; o do Mercado Livre (mesmo id, outra tabela) não ganha botão
 assert.match(html,/Processado por uma Spider conectada \(link de afiliado do Mercado Livre\)/);
 assert.match(html,/sem link de afiliado/); // erro do item do Mercado Livre aparece mesmo sem botão de retry
});

test('cadastra extensão com chave personalizada (não precisa ser UUID): autentica e aparece em "Ver chave"', async () => {
 const {sql,db}=database(); const env={DB:db,SETTINGS_ENCRYPTION_KEY:encryptionKey()};
 const create=(name,key)=>extensionSourcePage(new Request('https://manager.example/fontes/extensao-chrome',{method:'POST',headers:{'Origin':'https://manager.example'},body:new URLSearchParams({name,key})}),env,{});
 const res=await create('Tablet do Pedro','meu-tablet-2026');
 assert.equal(res.status,200);
 const html=await res.text();
 assert.match(html,/meu-tablet-2026/);
 assert.match(html,/class="key-qr"/); // QR code da chave, pra ler com a câmera do celular

 const capture=await extensionCapture(new Request('https://manager.example/api/extension/capture',{method:'POST',headers:{'x-api-key':'meu-tablet-2026','Content-Type':'application/json'},body:JSON.stringify({url:'https://loja.example/p/1'})}),env);
 assert.equal(capture.status,200); assert.deepEqual(await capture.json(),{ok:true,status:'queued',id:1});

 const id=sql.prepare("SELECT id FROM extensions WHERE name='Tablet do Pedro'").get().id;
 const viewRes=await extensionSourcePage(new Request(`https://manager.example/fontes/extensao-chrome/chave?id=${id}`),env,{});
 const viewHtml=await viewRes.text();
 assert.match(viewHtml,/meu-tablet-2026/);
 assert.match(viewHtml,/class="key-qr"/);
});

test('chave personalizada duplicada é recusada (409), não derruba o cadastro de outra extensão; fora do formato é recusada (400)', async () => {
 const {sql,db}=database(); const env={DB:db,SETTINGS_ENCRYPTION_KEY:encryptionKey()};
 const create=(name,key)=>extensionSourcePage(new Request('https://manager.example/fontes/extensao-chrome',{method:'POST',headers:{'Origin':'https://manager.example'},body:new URLSearchParams({name,key})}),env,{});
 assert.equal((await create('Tablet 1','minha-chave')).status,200);
 assert.equal((await create('Tablet 2','minha-chave')).status,409); // mesma chave de outra extensão
 assert.equal((await create('Tablet 3','curta')).status,400); // menos de 6 caracteres
 assert.equal((await create('Tablet 4','tem espaço')).status,400); // caractere fora do permitido
 assert.equal(sql.prepare("SELECT count(*) AS n FROM extensions").get().n,1); // só a primeira foi criada
});

test('trocar chave de uma extensão existente: a antiga para de autenticar, a nova (personalizada) passa a funcionar', async () => {
 const {sql,db}=database(); const env={DB:db,SETTINGS_ENCRYPTION_KEY:encryptionKey()};
 const id='11111111-1111-4111-8111-111111111111';
 sql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').run(id,'Notebook do João',await hash(extKey),new Date().toISOString());
 const trocar=key=>extensionSourcePage(new Request('https://manager.example/fontes/extensao-chrome/chave/trocar',{method:'POST',headers:{'Origin':'https://manager.example'},body:new URLSearchParams({id,key})}),env,{});
 const res=await trocar('nova-chave-pedro');
 assert.equal(res.status,200); assert.match(await res.text(),/nova-chave-pedro/);

 const oldAuth=await extensionCapture(new Request('https://manager.example/api/extension/capture',{method:'POST',headers:{'x-api-key':extKey,'Content-Type':'application/json'},body:JSON.stringify({url:'https://loja.example/p/1'})}),env);
 assert.equal(oldAuth.status,401); // chave antiga não autentica mais

 const newAuth=await extensionCapture(new Request('https://manager.example/api/extension/capture',{method:'POST',headers:{'x-api-key':'nova-chave-pedro','Content-Type':'application/json'},body:JSON.stringify({url:'https://loja.example/p/1'})}),env);
 assert.equal(newAuth.status,200); // chave nova autentica
});

test('imagem do produto enviado pela extensão fica oculta por padrão (botão com data-thumb-src, sem <img> eager que pesaria a página)', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 await extensionCapture(captureReq({url:'https://loja.example/p/com-print',title:'Produto com print'}),env);
 const id=sql.prepare("SELECT id FROM discount_queue WHERE url='https://loja.example/p/com-print'").get().id;
 sql.prepare("UPDATE discount_queue SET screenshot_key=? WHERE id=?").run('capturas/alguma-chave.png',id);

 const res=await extensionSourcePage(new Request('https://manager.example/fontes/extensao-chrome'),env,{});
 const html=await res.text();
 assert.doesNotMatch(html,/<img[^>]*src="\/fontes\/extensao-chrome\/captura/); // nada carrega a imagem sem clique
 assert.match(html,new RegExp(`class="ext-thumb-toggle" data-thumb-src="/fontes/extensao-chrome/captura\\?id=${id}&amp;tipo=print"`));
});

test('Spider autenticada acompanha o envio específico e suas falhas',async()=>{
 const {sql,db}=database(); await setupExtension(sql); const spiderKey='12345678-1234-4123-8123-abcdef012346';
 sql.prepare('INSERT INTO spiders(id,key_hash,enabled) VALUES(?,?,1)').run('spider-1',await hash(spiderKey));
 const sent=await extensionCapture(captureReq({url:'https://loja.example/item'}),{DB:db});const {id}=await sent.json();
 sql.prepare("UPDATE discount_queue SET status='failed',error='Preço ausente' WHERE id=?").run(id);
 const req=key=>new Request(`https://manager.example/api/spider/extension-status?id=${id}`,{headers:{'x-api-key':key}});
 assert.equal((await spiderExtensionStatus(req(extKey),{DB:db})).status,401);
 const response=await spiderExtensionStatus(req(spiderKey),{DB:db});assert.equal(response.status,200);
 const {item}=await response.json();assert.equal(item.id,id);assert.equal(item.status,'failed');assert.equal(item.error,'Preço ausente');
});
