import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const admin=uri(compile(await readFile(new URL('../src/admin.ts',import.meta.url),'utf8')));
const couponList=uri(compile(await readFile(new URL('../src/coupon-list.ts',import.meta.url),'utf8')));
const couponDetail=uri(compile(await readFile(new URL('../src/coupon-detail.ts',import.meta.url),'utf8')));
const couponMessage=uri(compile(await readFile(new URL('../src/coupon-message.ts',import.meta.url),'utf8')));
const code=compile(await readFile(new URL('../src/coupons.ts',import.meta.url),'utf8')).replace("'./admin'",JSON.stringify(admin)).replace("'./coupon-detail'",JSON.stringify(couponDetail)).replace("'./coupon-list'",JSON.stringify(couponList)).replace("'./coupon-message'",JSON.stringify(couponMessage));
const {validCouponUrl,ingestCoupons,couponsPage,matchesCouponBadWords}=await import(uri(code));
test('identifica a loja e rejeita outras origens',()=>{
 assert.equal(validCouponUrl('https://www.cuponomia.com.br/desconto/mercado-livre'),true);
 assert.equal(validCouponUrl('https://cuponomia.com.br.exemplo.com/desconto/mercado-livre'),false);
 assert.equal(validCouponUrl('http://cuponomia.com.br/desconto/shopee'),false);
});
test('salva cupom em revisão sem sobrescrever o estado nas próximas coletas',async()=>{
 let writes=[];
 const db={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},async first(){return sql.includes('source_urls') ? {store_domain:'mercadolivre.com'} : {id:'spider',enabled:1}}}},async batch(stmts){writes=stmts;}};
 const request=new Request('https://manager.descontobom.com/api/spider/cupons',{method:'POST',headers:{'x-api-key':'7aa87684-8c3d-405f-a748-4a75b2869130','Content-Type':'application/json'},body:JSON.stringify({source:'cuponomia',url:'https://www.cuponomia.com.br/desconto/mercado-livre',store_domain:'mercadolivre.com',cupons:[{codigo:'teste15',descricao:'15% em produtos selecionados'}]})});
 const result=await ingestCoupons(request,{DB:db,CATALOG_DB:db});
 assert.equal(result.status,200);assert.equal(writes.length,1);assert.equal(writes[0].args[0],'mercadolivre.com');assert.equal(writes[0].args[1],'TESTE15');
 const setClause=writes[0].sql.split('DO UPDATE SET')[1];
 assert.match(setClause,/status='active' WHERE coupons\.status='disabled'$/,'a atualização inteira só roda se o cupom estava desativado: ativos e em revisão ficam intocados, só os desativados são reativados e atualizados');
});

test('não salva cupom se a loja mudou durante a coleta',async()=>{
 const db={prepare(sql){return {bind(){return this},async first(){return sql.includes('source_urls') ? {store_domain:'amazon.com.br'} : {id:'spider',enabled:1}}}}};
 const request=new Request('https://manager.descontobom.com/api/spider/cupons',{method:'POST',headers:{'x-api-key':'7aa87684-8c3d-405f-a748-4a75b2869130'},body:JSON.stringify({source:'cuponomia',url:'https://www.cuponomia.com.br/desconto/mercado-livre',store_domain:'mercadolivre.com',cupons:[{codigo:'TESTE15'}]})});
 assert.equal((await ingestCoupons(request,{DB:db,CATALOG_DB:db})).status,409);
});

test('publicações mostra abas e formulário aponta para cupons',async()=>{
 const db={prepare(){return {async all(){return {results:[{id:4,code:'TESTE15',store_domain:'amazon.com.br',title:'Desconto',description:'Teste',status:'pending',last_seen_at:'2026-01-01',copy_count:0}]}}}}};
 const r=await couponsPage(new Request('https://manager.example/publicacoes/cupons'),{CATALOG_DB:db},{});const html=await r.text();
 assert.equal(r.status,200);assert.match(html,/href="\/publicacoes"/);assert.match(html,/href="\/publicacoes\/cupons" aria-current="page"/);assert.match(html,/action="\/publicacoes\/cupons"/);assert.match(html,/class="admin-shell"/);
});

test('bad words consideram código, título e texto original sem diferenciar acentos',()=>{
 assert.equal(matchesCouponBadWords({codigo:'MAIS20',source_description:'CUPOM EXCLUSIVO para membros'},['exclúsivo']),true);
 assert.equal(matchesCouponBadWords({codigo:'TESTE15',descricao:'15% de desconto'},['teste']),true);
 assert.equal(matchesCouponBadWords({codigo:'TESTE15',descricao:'15% de desconto'},['proibido']),false);
});
test('lote ignora apenas cupons com bad words sem gravar os demais indevidamente',async()=>{
 let writes=[]; const db={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('source_urls'))return {store_domain:'mercadolivre.com'};if(sql.includes('app_settings'))return {value:JSON.stringify(['exclusivo'])};return {id:'spider',enabled:1}}}},async batch(stmts){writes=stmts;}};
 const request=new Request('https://manager.descontobom.com/api/spider/cupons',{method:'POST',headers:{'x-api-key':'7aa87684-8c3d-405f-a748-4a75b2869130'},body:JSON.stringify({source:'cuponomia',url:'https://www.cuponomia.com.br/desconto/mercado-livre',store_domain:'mercadolivre.com',cupons:[{codigo:'VALIDO',source_title:'Oferta',source_description:'Para todos'},{codigo:'EXCLUIDO',source_title:'Oferta',source_description:'Preço EXCLUSÍVO'}]})});
 const r=await ingestCoupons(request,{DB:db,CATALOG_DB:db});assert.deepEqual(await r.json(),{ok:true,accepted:1,ignored:1,ignored_codes:['EXCLUIDO']});assert.equal(writes.length,1);assert.equal(writes[0].args[1],'VALIDO');
});
