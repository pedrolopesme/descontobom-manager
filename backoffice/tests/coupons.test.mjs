import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const admin=uri(compile(await readFile(new URL('../src/admin.ts',import.meta.url),'utf8')));
const code=compile(await readFile(new URL('../src/coupons.ts',import.meta.url),'utf8')).replace("'./admin'",JSON.stringify(admin));
const {couponStore,ingestCoupons}=await import(uri(code));
test('identifica a loja e rejeita outras origens',()=>{
 assert.equal(couponStore('https://www.cuponomia.com.br/desconto/mercado-livre'),'mercadolivre.com');
 assert.equal(couponStore('https://cuponomia.com.br.exemplo.com/desconto/mercado-livre'),null);
 assert.equal(couponStore('http://cuponomia.com.br/desconto/shopee'),null);
});
test('salva cupom em revisão sem sobrescrever o estado nas próximas coletas',async()=>{
 let writes=[];
 const db={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},async first(){return {id:'spider',enabled:1}}}},async batch(stmts){writes=stmts;}};
 const request=new Request('https://manager.descontobom.com/api/spider/cupons',{method:'POST',headers:{'x-api-key':'7aa87684-8c3d-405f-a748-4a75b2869130','Content-Type':'application/json'},body:JSON.stringify({source:'cuponomia',url:'https://www.cuponomia.com.br/desconto/mercado-livre',cupons:[{codigo:'teste15',descricao:'15% em produtos selecionados'}]})});
 const result=await ingestCoupons(request,{DB:db,CATALOG_DB:db});
 assert.equal(result.status,200);assert.equal(writes.length,1);assert.equal(writes[0].args[0],'mercadolivre.com');assert.equal(writes[0].args[1],'TESTE15');assert.doesNotMatch(writes[0].sql.split('DO UPDATE SET')[1],/\bstatus\s*=/);
});
