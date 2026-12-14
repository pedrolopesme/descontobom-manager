import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const admin=uri(compile(await readFile(new URL('../src/admin.ts',import.meta.url),'utf8')));
const crypto=uri(compile(await readFile(new URL('../src/crypto.ts',import.meta.url),'utf8')));
const source=(await readFile(new URL('../src/telegram-source.ts',import.meta.url),'utf8')).replace("'./admin'",JSON.stringify(admin)).replace("'./crypto'",JSON.stringify(crypto));
const {extractLinks,telegramWebhook}=await import(uri(compile(source)));
test('coleta links visíveis e links em texto formatado sem duplicar e rejeita endereços locais',()=>{
 const msg={text:'Veja https://exemplo.com/a?x=1 e https://127.0.0.1/privado. Veja https://exemplo.com/a?x=1',entities:[{type:'text_link',url:'https://exemplo.com/b'},{type:'text_link',url:'javascript:alert(1)'}]};
 assert.deepEqual(extractLinks(msg),['https://exemplo.com/a?x=1','https://exemplo.com/b']);
});
test('webhook só recebe mensagens do grupo e token configurados',async()=>{
 const inserted=[];const db={prepare(sql){return {args:[],bind(...a){this.args=a;return this},async first(){return {chat_id:'-10012345',secret:'segredo',token:'cifrado',enabled:1}}}},async batch(stmts){inserted.push(...stmts)}};
 const request=(secret,chat)=>new Request('https://manager.test/api/telegram/source',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':secret},body:JSON.stringify({message:{message_id:3,chat:{id:chat,type:'supergroup'},text:'https://exemplo.com/oferta'}})});
 assert.equal((await telegramWebhook(request('errado',-10012345),{DB:db})).status,403);
 assert.equal((await telegramWebhook(request('segredo',-10099999),{DB:db})).status,200);assert.equal(inserted.length,0);
 assert.equal((await telegramWebhook(request('segredo',-10012345),{DB:db})).status,200);assert.equal(inserted.length,1);assert.equal(inserted[0].args[2],'https://exemplo.com/oferta');
});
test('Spider ativa reserva um item por operação atômica',async()=>{
 const {telegramQueue}=await import(uri(compile(source)));let query='';let bound=[];
 const db={prepare(sql){return {bind(...args){bound=args;return this},async first(){if(sql.startsWith('SELECT id FROM spiders'))return {id:'spider'};query=sql;return {id:7,url:'https://exemplo.com',lease_token:'a'}}}}};
 const request=new Request('https://manager.test/api/spider/telegram-queue',{method:'POST',headers:{'x-api-key':'12345678-1234-4123-8123-123456789abc'},body:JSON.stringify({action:'claim'})});
 const res=await telegramQueue(request,{DB:db});assert.equal(res.status,200);assert.match(query,/UPDATE telegram_source_queue/);assert.match(query,/RETURNING/);assert.equal(bound[1],'spider');assert.equal((await res.json()).item.id,7);
});
test('aviso de sucesso inclui botão da oferta e erro não inclui botão',async()=>{
 const {noticeContent}=await import(uri(compile(source)));
 const url='https://descontobom.com/promocao/exemplo';
 assert.deepEqual(noticeContent('done',url).reply_markup,{inline_keyboard:[[{text:'Ver oferta no DescontoBom',url}]]});
 assert.equal(noticeContent('failed',url).reply_markup,undefined);
 assert.equal(noticeContent('done','https://outro.example/promocao/exemplo').reply_markup,undefined);
});
