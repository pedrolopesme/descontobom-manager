import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const load=async n=>ts.transpileModule(await readFile(new URL('../src/'+n+'.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const admin=uri(await load('admin')),list=uri(await load('coupon-list')),detail=uri(await load('coupon-detail')),message=uri(await load('coupon-message'));
const extraction=uri('export async function extractManualUrls(){return []}');
const manual=await import(uri((await load('manual-queue')).replace("'./admin.ts'",JSON.stringify(admin)).replace("'./coupon-list.ts'",JSON.stringify(list)).replace("'./manual-url-extraction.ts'",JSON.stringify(extraction))));
const coupons=await import(uri((await load('coupons')).replace("'./admin'",JSON.stringify(admin)).replace("'./coupon-list'",JSON.stringify(list)).replace("'./coupon-detail'",JSON.stringify(detail)).replace("'./coupon-message'",JSON.stringify(message))));
const catalog=await import(list);
const db={prepare(){return{bind(){return this},async all(){return{results:[]}}}},async batch(rows){return rows.map(()=>({meta:{changes:1}}))}};
test('publicação manual oferece abas separadas e apenas a aba de cupons mostra o formulário de cupom',async()=>{
 const a=await(await manual.manualQueuePage(new Request('https://manager.example/envios'),{DB:db},{})).text();
 const b=await(await manual.manualQueuePage(new Request('https://manager.example/envios?tipo=cupons'),{DB:db},{})).text();
 assert.match(a,/Publicação manual/);assert.match(a,/Tipos de publicação manual/);assert.doesNotMatch(a,/submit-coupon-input/);
 assert.match(b,/submit-coupon-input/);assert.match(b,/create-list/);assert.match(b,/Ver cupons cadastrados/);
 assert.doesNotMatch(catalog.couponList([]).html,/submit-coupon-input/);
});
test('envio de cupom pela nova aba permanece na publicação manual',async()=>{
 const form=new FormData();form.set('action','submit-coupon-input');form.set('message','🎟️ CUPOM25 https://bit.ly/exemplo');
 const req=new Request('https://manager.example/envios?tipo=cupons',{method:'POST',headers:{Origin:'https://manager.example'},body:form});
 const response=await coupons.couponsPage(req,{DB:db,CATALOG_DB:{},CATEGORY_MEDIA:{async put(){},async delete(){}}},{});
 assert.equal(response.status,303);assert.equal(response.headers.get('Location'),'/envios?tipo=cupons&enviado=1');
});
