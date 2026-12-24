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
const {extensionCapture,extensionSubmissions,parseCaptureBody,validCaptureUrl,pngBytesFromDataUrl}=extensionSource;

function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
  CREATE TABLE extensions(id TEXT PRIMARY KEY,name TEXT,key_hash TEXT UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT,last_seen TEXT);
  CREATE TABLE discount_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,extension_id TEXT NOT NULL,url TEXT NOT NULL,opengraph TEXT NOT NULL DEFAULT '{}',html_key TEXT,screenshot_key TEXT,page_title TEXT,status TEXT NOT NULL DEFAULT 'pending',lease_token TEXT,lease_until TEXT,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,site_url TEXT,created_at TEXT NOT NULL,completed_at TEXT);
  CREATE UNIQUE INDEX active_url ON discount_queue(url) WHERE status IN ('pending','leased');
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

test('lista os envios da extensão com status e link de publicação quando houver', async () => {
 const {sql,db}=database(); await setupExtension(sql); const env={DB:db};
 await extensionCapture(captureReq({url:'https://loja.example/p/1',title:'Produto A'}),env);
 await extensionCapture(captureReq({url:'https://loja.example/p/2',title:'Produto B'}),env);
 sql.prepare("UPDATE discount_queue SET status='done',site_url=? WHERE url='https://loja.example/p/1'").run('https://descontobom.com/promocao/produto-a');

 const listReq=(key=extKey)=>new Request('https://manager.example/api/extension/submissions',{method:'GET',headers:{'x-api-key':key}});
 const unauthorized=await extensionSubmissions(listReq('00000000-0000-4000-8000-000000000000'),env); assert.equal(unauthorized.status,401);
 const preflight=await extensionSubmissions(new Request('https://manager.example/api/extension/submissions',{method:'OPTIONS'}),env); assert.equal(preflight.status,204); assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),'*');
 const ok=await extensionSubmissions(listReq(),env); assert.equal(ok.headers.get('Access-Control-Allow-Origin'),'*');
 const {items}=await ok.json();
 assert.equal(items.length,2);
 assert.equal(items[0].url,'https://loja.example/p/2'); assert.equal(items[0].title,'Produto B'); assert.equal(items[0].status,'pending'); assert.equal(items[0].site_url,null);
 assert.equal(items[1].url,'https://loja.example/p/1'); assert.equal(items[1].status,'done'); assert.equal(items[1].site_url,'https://descontobom.com/promocao/produto-a');
});
