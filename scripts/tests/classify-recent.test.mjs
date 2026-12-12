import test from 'node:test';
import assert from 'node:assert/strict';
import { run, decisionBody, updateSql } from '../classify-recent.mjs';

test('pedido ao Jev usa descrição da categoria e nome exato',()=>{assert.deepEqual(decisionBody('typesafe/jev-1.14','produto',[{id:2,name:'Casa',description:'Itens de casa'}]),{model:'typesafe/jev-1.14',state:'produto',questions:{category_2:{type:'noul',instructions:'Este produto pertence à categoria Casa? Itens de casa'}}})});
test('gravação preserva categorias concorrentes e publicação atual',()=>{assert.match(updateSql,/NOT EXISTS/);assert.match(updateSql,/cl\.publishing_id=\?/);assert.match(updateSql,/datetime\(cl\.publish_on\)>=datetime\(\?\)/)});
test('processa, ignora baixa confiança e preserva alterações concorrentes',async()=>{
 const bytes=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12)),k=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt']),encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode('fake-key'));
 const settings=[['visionApiKey',Buffer.from(iv).toString('base64')+'.'+Buffer.from(encrypted).toString('base64')],['categoryEnabled','1'],['categoryModel','typesafe/jev-1.14']].map(([key,value])=>({key,value}));
 const cats=[{id:1,name:'Casa',description:'Itens domésticos'}];let page=0,writes=[];
 const products=[1,2,3].map(id=>({publishing_id:id,product_id:String(id),name:String(id),description:'',store_name:'Loja',full_price:0,discounted_price:10,rating:0,rating_count:0,tags:'[]'}));
 const fetcher=async(url,init)=>{const req=JSON.parse(init.body);if(url.includes('/d1/')){let results=[],meta={};if(req.sql.includes('app_settings'))results=settings;else if(req.sql.includes('SELECT id,name'))results=cats;else if(req.sql.includes('INSERT OR IGNORE')){writes.push(req.params);meta.changes=req.params[0]==='3'?0:1}else if(req.sql.includes('SELECT cl.publishing_id'))results=page++===0?products:[];return Response.json({success:true,result:[{success:true,results,meta}]})}
 const id=req.state.match(/# Título:\n(\d+)/)?.[1];return Response.json({answers:{category_1:{noul:id==='2'?0.3:0.98}}})};
 let saved;const report=await run({account:'test',token:'fake',encryptionKey:Buffer.from(bytes).toString('base64'),start:'2026-12-05T10:54:12Z',end:'2026-12-12T10:54:12Z',fetcher,progress:()=>{},saveReport:async x=>{saved=structuredClone(x)}});
 assert.equal(report.examined,3);assert.equal(report.classified,1);assert.equal(report.no_confident_category,1);assert.equal(report.changed_during_processing,1);assert.equal(report.errors.length,0);assert.equal(writes.length,2);assert.equal(writes[0][5],'2026-12-12T10:54:12Z');assert.equal(saved.classified,1);
});
