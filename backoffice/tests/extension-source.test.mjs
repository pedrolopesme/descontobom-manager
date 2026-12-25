import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const read=async n=>compile(await readFile(new URL('../src/'+n+'.ts',import.meta.url),'utf8'));
const admin=uri(await read('admin')),cryptoModule=uri(await read('crypto'));
const extensionSource=await import(uri((await read('extension-source')).replace("'./admin'",JSON.stringify(admin)).replace("'./crypto'",JSON.stringify(cryptoModule))));
const {extensionCapture,extensionSubmissions,extensionSourcePage,parseCaptureBody,validCaptureUrl,pngBytesFromDataUrl}=extensionSource;

function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
  CREATE TABLE extensions(id TEXT PRIMARY KEY,name TEXT,key_hash TEXT UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT,last_seen TEXT);
  CREATE TABLE discount_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,extension_id TEXT NOT NULL,url TEXT NOT NULL,opengraph TEXT NOT NULL DEFAULT '{}',html_key TEXT,screenshot_key TEXT,page_title TEXT,status TEXT NOT NULL DEFAULT 'pending',lease_token TEXT,lease_until TEXT,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,site_url TEXT,created_at TEXT NOT NULL,completed_at TEXT);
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

async function setupExtension(sql,{enabled=1}={}){
 sql.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,?,?)').run('ext-1','Notebook do João',await hash(extKey),enabled,new Date().toISOString());
}
function captureReq(body,key=extKey){return new Request('https://manager.example/api/extension/capture',{method:'POST',headers:{'x-api-key':key,'Content-Type':'application/json'},body:JSON.stringify(body)})}

test('valida o corpo do envio: URL, limites de tamanho e OpenGraph', () => {
 assert.equal(parseCaptureBody(null),null);
 assert.equal(parseCaptureBody({url:'javascript:alert(1)'}),null);
 assert.equal(parseCaptureBody({url:'http://127.0.0.1/produto'}),null);
 assert.equal(parseCaptureBody({url:'https://loja.example/p/1',opengraph:{'og:title':'x'.repeat(2001)}}),null);
 assert.equal(parseCaptureBody({url:'https://loja.example/p/1',opengraph:{'bad key':'x'}}),null);
 const ok=parseCaptureBody({url:'https://loja.example/p/1',title:' Produto ',html:'<html></html>',opengraph:{'og:title':'Produto','og:price:amount':'199.90'}});
 assert.deepEqual(ok,{url:'https://loja.example/p/1',title:'Produto',html:'<html></html>',screenshot:null,opengraph:{'og:title':'Produto','og:price:amount':'199.90'}});
});

test('valida a assinatura PNG do print', () => {
 assert.equal(pngBytesFromDataUrl('data:image/png;base64,abc!'),null);
 assert.equal(pngBytesFromDataUrl('data:image/jpeg;base64,'+Buffer.from('x').toString('base64')),null);
 assert.ok(pngBytesFromDataUrl(png) instanceof Uint8Array);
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
 let r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued'});
 r=await extensionCapture(captureReq(body),env); assert.deepEqual(await r.json(),{ok:true,status:'duplicate'});
 r=await extensionCapture(captureReq(body,'00000000-0000-4000-8000-000000000000'),env); assert.equal(r.status,401);
 const row=sql.prepare("SELECT extension_id,url,status,page_title FROM discount_queue WHERE extension_id='ext-1'").get();
 assert.equal(row.url,'https://loja.example/p/123'); assert.equal(row.status,'pending'); assert.equal(row.page_title,'Produto X');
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

test('Mercado Livre vai pra fila do Telegram/Spider (link de afiliado só a Spider gera), não pro discount_queue', async () => {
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

test('Magazine Luiza vai pra fila do Telegram/Spider (CDN de imagens barrado por antibot), não pro discount_queue', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 const body={url:'https://www.magazineluiza.com.br/cadeira-escritorio/p/ak0c0ah/mo/cdpd/',title:'Cadeira',html:'<html></html>',screenshot:png,opengraph:{}};
 let r=await extensionCapture(captureReq(body),env); assert.equal(r.status,200); assert.deepEqual(await r.json(),{ok:true,status:'queued'});
 assert.equal(sql.prepare("SELECT count(*) AS n FROM discount_queue").get().n,0); // nada no discount_queue
 const row=sql.prepare("SELECT chat_id,url,status FROM telegram_source_queue WHERE chat_id='__ext__:ext-1'").get();
 assert.equal(row.url,body.url); assert.equal(row.status,'pending');
 r=await extensionCapture(captureReq(body),env); assert.deepEqual(await r.json(),{ok:true,status:'duplicate'}); // mesma URL pendente
 // variantes do domínio (www, apelido magalu.com) também desviam
 for (const url of ['https://magazineluiza.com.br/outro-produto','https://www.magalu.com/produto-x']) {
  await extensionCapture(captureReq({ ...body, url }), env);
 }
 assert.equal(sql.prepare("SELECT count(*) AS n FROM telegram_source_queue WHERE chat_id='__ext__:ext-1'").get().n,3);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM discount_queue").get().n,0);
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
