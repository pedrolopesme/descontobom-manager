import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const read=async n=>compile(await readFile(new URL('../src/'+n+'.ts',import.meta.url),'utf8'));
const admin=uri(await read('admin')),cryptoModule=uri(await read('crypto')),couponList=uri(await read('coupon-list'));
const classify=uri(await read('classify'));
const extraction=uri((await read('manual-url-extraction')).replace("'./crypto.ts'",JSON.stringify(cryptoModule)).replace("'./classify.ts'",JSON.stringify(classify)));
const manual=await import(uri((await read('manual-queue')).replace("'./admin.ts'",JSON.stringify(admin)).replace("'./coupon-list.ts'",JSON.stringify(couponList)).replace("'./manual-url-extraction.ts'",JSON.stringify(extraction))));
const telegram=await import(uri((await read('telegram-source')).replace("'./admin'",JSON.stringify(admin)).replace("'./crypto'",JSON.stringify(cryptoModule))));
function database(){
 const sql=new DatabaseSync(':memory:');sql.exec(`CREATE TABLE spiders(id TEXT,key_hash TEXT,enabled INTEGER); CREATE TABLE telegram_source(id INTEGER,enabled INTEGER); CREATE TABLE extensions(id TEXT,enabled INTEGER); CREATE TABLE telegram_source_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,chat_id TEXT NOT NULL,message_id INTEGER NOT NULL,url TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL,lease_token TEXT,lease_spider TEXT,lease_until TEXT,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,completed_at TEXT,UNIQUE(chat_id,message_id,url)); CREATE UNIQUE INDEX active_url ON telegram_source_queue(url) WHERE status IN ('pending','leased'); CREATE TABLE telegram_source_notices(queue_id INTEGER PRIMARY KEY,status TEXT NOT NULL,site_url TEXT NOT NULL DEFAULT '',error TEXT); CREATE TABLE discount_queue(id INTEGER PRIMARY KEY,status TEXT,error TEXT,site_url TEXT);`);
 const db={prepare(query){return {args:[],bind(...args){this.args=args;return this},async first(){return sql.prepare(query).get(...this.args)??null},async run(){const r=sql.prepare(query).run(...this.args);return {meta:{changes:Number(r.changes)}}},async all(){return {results:sql.prepare(query).all(...this.args)}}}},async batch(stmts){const out=[];for(const s of stmts)out.push(await s.run());return out}};return {sql,db};
}
const key='12345678-1234-4123-8123-123456789abc';
const hash=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
const queueReq=body=>new Request('https://manager.example/api/spider/telegram-queue',{method:'POST',headers:{'x-api-key':key},body:JSON.stringify(body)});
function submit(url,action=''){const f=new FormData();f.set('url',url);if(action)f.set('action',action);return new Request('https://manager.example/envios',{method:'POST',headers:{Origin:'https://manager.example'},body:f})}
test('envios do Manager entram na mesma fila mesmo com Telegram desligado e mostram a URL publicada',async()=>{
 const {sql,db}=database();sql.prepare('INSERT INTO spiders VALUES(?,?,1)').run('spider',await hash(key));sql.exec('INSERT INTO telegram_source VALUES(1,0)');const env={DB:db};
 let r=await manual.manualQueuePage(submit('https://loja.example/p/123?variant=1'),env,{});assert.equal(r.status,303);assert.match(r.headers.get('Location'),/envio=enviado/);
 r=await manual.manualQueuePage(submit('https://loja.example/p/123?variant=1'),env,{});assert.match(r.headers.get('Location'),/envio=duplicado/);
 const claim=await (await telegram.telegramQueue(queueReq({action:'claim'}),env)).json();assert.equal(claim.item.url,'https://loja.example/p/123?variant=1');
 assert.equal((await (await telegram.telegramQueue(queueReq({action:'claim'}),env)).json()).item,null);
 const finish=await telegram.telegramQueue(queueReq({action:'finish',id:claim.item.id,lease_token:claim.item.lease_token,status:'done',site_url:'https://descontobom.com/promocao/produto'}),env);assert.equal(finish.status,200);
 const html=await (await manual.manualQueuePage(new Request('https://manager.example/envios'),env,{})).text();assert.match(html,/Publicado/);assert.match(html,/Publicação manual/);assert.match(html,/href="\/envios" aria-current="page"/);assert.match(html,/name="return_to" value="envios"/);assert.match(html,/https:\/\/descontobom.com\/promocao\/produto/);
 const notice=sql.prepare('SELECT status FROM telegram_source_notices').get();assert.equal(notice.status,'internal');
});
test('rejeita URL inválida e requisições de outra origem',async()=>{
 const {db}=database();const env={DB:db};assert.equal((await manual.manualQueuePage(submit('http://127.0.0.1/'),env,{})).status,400);
 const f=new FormData();f.set('url','https://loja.example/item');const r=await manual.manualQueuePage(new Request('https://manager.example/envios',{method:'POST',headers:{Origin:'https://outro.example'},body:f}),env,{});assert.equal(r.status,403);
});

test('envio da extensão libera a Spider e o Manager finaliza o status depois',async()=>{
 const {sql,db}=database();sql.prepare('INSERT INTO spiders VALUES(?,?,1)').run('spider',await hash(key));sql.exec('INSERT INTO telegram_source VALUES(1,0)');const env={DB:db,CATALOG_DB:db};
 await manual.manualQueuePage(submit('https://loja.example/item'),env,{});
 const claim=await (await telegram.telegramQueue(queueReq({action:'claim'}),env)).json();
 sql.prepare('INSERT INTO discount_queue VALUES(?,?,?,?)').run(97,'pending',null,null);
 const handed=await telegram.telegramQueue(queueReq({action:'extension_handoff',id:claim.item.id,lease_token:claim.item.lease_token,extension_id:97}),env);
 assert.equal(handed.status,200);assert.equal(sql.prepare('SELECT status FROM telegram_source_queue').get().status,'delegated');
 await telegram.reconcileExtensionHandoffs(env);assert.equal(sql.prepare('SELECT status FROM telegram_source_queue').get().status,'delegated');
 sql.prepare('UPDATE discount_queue SET status=?,site_url=? WHERE id=97').run('done','https://descontobom.com/promocao/produto');
 await telegram.reconcileExtensionHandoffs(env);
 assert.equal(sql.prepare('SELECT status FROM telegram_source_queue').get().status,'done');
 assert.equal(sql.prepare('SELECT site_url FROM telegram_source_notices').get().site_url,'https://descontobom.com/promocao/produto');
 await telegram.reconcileExtensionHandoffs(env);assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_source_notices').get().n,1);
});

test('interpreta texto livre e enfileira ofertas separadamente preservando os endereços',async()=>{
 const {sql,db}=database();const original=db.prepare.bind(db);const secret=Buffer.alloc(32,7).toString('base64');
 const {encrypt}=await import(cryptoModule);const encrypted=await encrypt('test-key',secret);
 db.prepare=(q)=>q.includes('FROM app_settings')?{async all(){return {results:[{key:'visionApiKey',value:encrypted},{key:'editorModel',value:'test-model'}]}}}:original(q);
 const urls=['https://loja.example/a?x=1&y=2','https://outra.example/b#v=2']; const before=globalThis.fetch;
 globalThis.fetch=async (_url,init)=>{const payload=JSON.parse(init.body);assert.equal(JSON.parse(payload.messages[1].content).mensagem,`Veja ${urls[0]} e oferta (${urls[1]})`);return Response.json({choices:[{message:{content:JSON.stringify({indices:[1,2]})}}]})};
 try {const response=await manual.manualQueuePage(submit(`Veja ${urls[0]} e oferta (${urls[1]})`),{DB:db,SETTINGS_ENCRYPTION_KEY:secret},{});assert.equal(response.status,303);assert.match(response.headers.get('Location'),/lote-2-0/);assert.deepEqual(sql.prepare('SELECT url FROM telegram_source_queue ORDER BY id').all().map(x=>x.url),urls)} finally {globalThis.fetch=before}
});

test('não enfileira URL inventada pela IA e preserva o texto para corrigir',async()=>{
 const {sql,db}=database();const original=db.prepare.bind(db);const secret=Buffer.alloc(32,4).toString('base64');const {encrypt}=await import(cryptoModule);const encrypted=await encrypt('test-key',secret);
 db.prepare=q=>q.includes('FROM app_settings')?{async all(){return {results:[{key:'visionApiKey',value:encrypted}]}}}:original(q);
 const before=globalThis.fetch;globalThis.fetch=async()=>Response.json({choices:[{message:{content:'{"indices":[99]}'}}]});
 try {const response=await manual.manualQueuePage(submit('Veja https://loja.example/original'),{DB:db,SETTINGS_ENCRYPTION_KEY:secret},{});assert.equal(response.status,502);assert.match(await response.text(),/Veja https:\/\/loja.example\/original/);assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_source_queue').get().n,0)} finally {globalThis.fetch=before}
});


test('lista longa com Markdown, repetição, parâmetros e URLs de busca mantém todas as URLs originais',async()=>{
 const {manualUrlCandidates}=await import(extraction);
 const links=Array.from({length:40},(_,i)=>`https://loja.example/produto/${i}?ref=abc&variacao=${i}`);
 const texto=links.map((u,i)=>i%2?`[oferta ${i}](${u})`:`[${u}](${u})`).join('  •  ');
 assert.deepEqual(manualUrlCandidates(texto,manual.validManualUrl),links);
 const esc='https://produto.mercadolivre.com.br/MLB-2121787541-chuteira-joma-futsal-top-flex-original-\\_JM';
 assert.deepEqual(manualUrlCandidates(`[${esc}](${esc}) https://shopee.com.br/search?keyword=tenis%20joma`,manual.validManualUrl),[esc.replace('\\_','_'),'https://shopee.com.br/search?keyword=tenis%20joma']);
});
