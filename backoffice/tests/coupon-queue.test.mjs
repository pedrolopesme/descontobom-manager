import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const read=async n=>compile(await readFile(new URL('../src/'+n+'.ts',import.meta.url),'utf8'));
const admin=uri(await read('admin')), crypt=uri(await read('crypto'));
const {telegramQueue}=await import(uri((await read('telegram-source')).replace("'./admin'",JSON.stringify(admin)).replace("'./crypto'",JSON.stringify(crypt))));
const key='12345678-1234-4123-8123-123456789abc';
const request=body=>new Request('https://manager.example/api/spider/telegram-queue',{method:'POST',headers:{'x-api-key':key},body:JSON.stringify(body)});
const token='12345678-1234-4123-8123-123456789abc';
function env() {
  const batches=[];
  const db={prepare(query){return {query,args:[],bind(...args){this.args=args;return this},async first(){if(query.includes('FROM spiders'))return {id:'spider'};if(query.includes('SELECT chat_id,message_id'))return {chat_id:'__coupon_list__:42',message_id:9};return null}}},async batch(items){batches.push(items);return items.map(()=>({meta:{changes:1}}))}};
  return {DB:db,CATALOG_DB:{},batches};
}
test('lista recebida com reserva válida enfileira os produtos e conclui a lista no mesmo lote',async()=>{
  const e=env();
  const r=await telegramQueue(request({action:'coupon_discovered',id:7,lease_token:token,urls:['https://produto.mercadolivre.com.br/MLB-12345-produto']}),e);
  assert.equal(r.status,200);assert.equal(e.batches.length,1);assert.equal(e.batches[0].length,2);
  assert.equal(e.batches[0][0].args[0],'__coupon_product__:42');assert.match(e.batches[0][1].query,/UPDATE telegram_source_queue/);
});
test('rejeita produtos de outros domínios sem escrever na fila',async()=>{
  const e=env();const r=await telegramQueue(request({action:'coupon_discovered',id:7,lease_token:token,urls:['https://evil.example/MLB123']}),e);
  assert.equal(r.status,400);assert.equal(e.batches.length,0);
});
