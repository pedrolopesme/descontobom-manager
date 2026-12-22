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

test('rejeita código ou link inventado pela IA antes de salvar o cupom',async()=>{
  const e=env();let catalogWrites=0;
  e.DB.prepare=query=>({query,args:[],bind(...args){this.args=args;return this},async first(){if(query.includes('FROM spiders'))return{id:'spider'};if(query.includes('SELECT url,message_id'))return{url:'https://manager.descontobom.com/coupon-input/12345678-1234-4123-8123-123456789abc',message_id:1};return null}});
  e.CATEGORY_MEDIA={async get(){return {async json(){return {text:'OFERTAMELI25 25% OFF https://bit.ly/49RWMrI'}}}}};
  e.CATALOG_DB={prepare(){catalogWrites++;throw new Error('não deve gravar')}};
  const r=await telegramQueue(request({action:'coupon_input_submit',id:7,lease_token:token,coupon:{code:'OFERTAMELI25',url:'https://bit.ly/invalid'}}),e);
  assert.equal(r.status,400);assert.equal(catalogWrites,0);
});

test('ignora cupom ativo ou em revisão sem alterar dados ou enfileirar lista',async()=>{
 const e=env();let deleted=false;const sql=[];
 e.DB.prepare=query=>({query,args:[],bind(...args){this.args=args;return this},async first(){if(query.includes('FROM spiders'))return{id:'spider'};if(query.includes('SELECT url,message_id'))return{url:'https://manager.descontobom.com/coupon-input/12345678-1234-4123-8123-123456789abc',message_id:1};return null},async run(){sql.push(query);return{meta:{changes:1}}}});
 e.CATEGORY_MEDIA={async get(){return{async json(){return{text:'OFERTAMELI25 25% OFF https://bit.ly/49RWMrI'}}}},async delete(){deleted=true}};
 e.CATALOG_DB={prepare(query){assert.match(query,/WHERE coupons.status='disabled'/);return{bind(){return this},async first(){return null}}}};
 const r=await telegramQueue(request({action:'coupon_input_submit',id:7,lease_token:token,coupon:{code:'OFERTAMELI25',url:'https://bit.ly/49RWMrI'}}),e);
 assert.equal(r.status,200);assert.equal((await r.json()).ignored,true);assert.equal(deleted,true);assert.equal(e.batches.length,0);assert.match(sql[0],/status='done'/);
});

test('reativa cupom desativado e enfileira a lista',async()=>{
 const e=env();
 e.DB.prepare=query=>({query,args:[],bind(...args){this.args=args;return this},async first(){if(query.includes('FROM spiders'))return{id:'spider'};if(query.includes('SELECT url,message_id'))return{url:'https://manager.descontobom.com/coupon-input/12345678-1234-4123-8123-123456789abc',message_id:1};return null}});
 e.CATEGORY_MEDIA={async get(){return{async json(){return{text:'OFERTAMELI25 25% OFF https://bit.ly/49RWMrI'}}}},async delete(){}};
 e.CATALOG_DB={prepare(query){assert.match(query,/status='active' WHERE coupons.status='disabled'/);return{bind(){return this},async first(){return{id:42,status:'active'}}}}};
 const r=await telegramQueue(request({action:'coupon_input_submit',id:7,lease_token:token,coupon:{code:'OFERTAMELI25',url:'https://bit.ly/49RWMrI'}}),e);
 assert.equal(r.status,200);assert.equal(e.batches.length,1);assert.equal(e.batches[0][0].args[0],'__coupon_list__:42');
});

test('separa o destino explícito do link de coleta antes de enviar para a IA',async()=>{
 const e=env();
 e.DB.prepare=query=>({bind(){return this},async first(){if(query.includes('FROM spiders'))return{id:'spider'};if(query.includes('SELECT url,message_id'))return{url:'https://manager.descontobom.com/coupon-input/12345678-1234-4123-8123-123456789abc',message_id:1};return null}});
 e.CATEGORY_MEDIA={async get(){return{async json(){return{text:'CUPOM30 https://bit.ly/4AlJO0g\nLink da loja: https://loja.example/oferta'}}}}};
 const r=await telegramQueue(request({action:'coupon_input_get',id:7,lease_token:token}),e);
 const body=await r.json();assert.equal(r.status,200);assert.match(body.text,/bit\.ly\/4AlJO0g/);assert.doesNotMatch(body.text,/loja\.example/);
});

test('cadastra cupom novo já ativo ao interpretar a mensagem',async()=>{
 const e=env();
 e.DB.prepare=query=>({query,args:[],bind(...args){this.args=args;return this},async first(){if(query.includes('FROM spiders'))return{id:'spider'};if(query.includes('SELECT url,message_id'))return{url:'https://manager.descontobom.com/coupon-input/12345678-1234-4123-8123-123456789abc',message_id:1};return null}});
 e.CATEGORY_MEDIA={async get(){return{async json(){return{text:'CUPOM30 https://bit.ly/4AlJO0g'}}}},async delete(){}};
 e.CATALOG_DB={prepare(query){assert.match(query,/redirect_url,status\) VALUES\([^`]*'specific',\?,'active'\)/);return{bind(){return this},async first(){return{id:43,status:'active'}}}}};
 const r=await telegramQueue(request({action:'coupon_input_submit',id:7,lease_token:token,coupon:{code:'CUPOM30',url:'https://bit.ly/4AlJO0g'}}),e);
 assert.equal(r.status,200);assert.equal(e.batches[0][0].args[0],'__coupon_list__:43');
});
