import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
// A aba "Vitrine no site" fica em ./storefront (catálogo do site); aqui só a página de leitura importa.
const storefront='data:text/javascript;base64,'+Buffer.from("export const TABS_CSS='';export const storeTabs=()=>'';export const storesTabs=()=>'';export const storeFrame=(m,c)=>c;export const storeVitrine=async()=>new Response('vitrine');export const storeCategoriesPage=async()=>new Response('categorias');").toString('base64');
const read=async name=>compile(await readFile(new URL('../src/'+name+'.ts',import.meta.url),'utf8'));
const admin=uri(await read('admin')),images=uri(await read('image-sources')),timings=uri(await read('store-vision-timings'));
const code=(await read('store-settings')).replace("'./store-credentials'",JSON.stringify(uri(await read('store-credentials')))).replace("'./admin'",JSON.stringify(admin)).replace("'./image-sources'",JSON.stringify(images)).replace("'./store-vision-timings'",JSON.stringify(timings)).replace("'./storefront'",JSON.stringify(storefront));
const {manageSource}=await import(uri(code));
function env(){let writes=[];const db={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('SELECT name FROM sources'))return {name:'teste'};if(sql.includes('count(*)'))return {n:JSON.parse(this.args[0]).filter(x=>['https://one','https://two'].includes(x.url)).length};return null}}},async batch(stmts){writes.push(stmts.map(s=>({sql:s.sql,args:s.args})))}};return {DB:db,writes}}
function form(general='7',urls=['https://one','https://two'],limits=['2','0']){const f=new FormData();f.set('source','teste');f.set('action','limits');f.set('source_limit',general);urls.forEach(x=>f.append('limit_url',x));limits.forEach(x=>f.append('limit_value',x));return f}
function request(data,origin='https://manager.example'){return new Request('https://manager.example/enderecos',{method:'POST',headers:{Origin:origin},body:data})}
test('salva limites da fonte e endereços na mesma operação',async()=>{const e=env(),r=await manageSource(request(form()),e);assert.equal(r.status,303);assert.match(r.headers.get('Location'),/r=limits/);assert.equal(e.writes.length,1);assert.equal(e.writes[0][0].args[1],7);assert.deepEqual(JSON.parse(e.writes[0][1].args[0]),[{url:'https://one',max:2},{url:'https://two',max:0}])});
test('rejeita números inválidos, endereços alheios e origem diferente sem gravar',async()=>{const e=env();assert.equal((await manageSource(request(form('-1')),e)).status,400);assert.equal((await manageSource(request(form('1',['https://outro'],['1'])),e)).status,409);assert.equal((await manageSource(request(form(),'https://evil.example'),e)).status,403);assert.equal(e.writes.length,0)});
test('zero indica ausência de limite sem apagar configurações de endereços',async()=>{const e=env(),r=await manageSource(request(form('0',['https://one'],['5'])),e);assert.equal(r.status,303);assert.equal(e.writes[0][0].args[1],0);assert.equal(JSON.parse(e.writes[0][1].args[0])[0].max,5)});
test('salva cada limite independentemente e verifica se o endereço pertence à fonte',async()=>{
 const writes=[];const e={DB:{prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('SELECT name FROM sources'))return {name:'teste'};if(sql.includes('SELECT url FROM source_urls'))return this.args[1]==='https://one'?{url:this.args[1]}:null},async run(){writes.push({sql,args:this.args})}}}}};
 const f=new FormData();f.set('source','teste');f.set('action','address_limit');f.set('url','https://one');f.set('limit_value','8');
 assert.equal((await manageSource(request(f),e)).status,303);assert.equal(writes.length,1);assert.deepEqual(writes[0].args,['teste','https://one',8]);
 f.set('url','https://outro');assert.equal((await manageSource(request(f),e)).status,404);f.set('url','https://one');f.set('limit_value','-1');assert.equal((await manageSource(request(f),e)).status,400);assert.equal(writes.length,1);
 f.set('action','source_limit');f.set('source_limit','20');assert.equal((await manageSource(request(f),e)).status,303);assert.equal(writes.length,2);assert.deepEqual(writes[1].args,['teste',20]);
});
test('formulário envia para /enderecos mesmo com campo action no formulário',async()=>{
 const {uiScript}=await import(uri(await read('ui')));const start=uiScript.indexOf(" // --- Limites da fonte:");const end=uiScript.indexOf(' // --- Interruptores:',start);assert.ok(start>=0&&end>start);
 let submit,requested;const document={addEventListener(type,fn){if(type==='submit')submit=fn}};
 class FakeForm{constructor(){this.action={value:'address_limit'};this.status={textContent:'',classList:{remove(){},add(){}}};this.button={disabled:false};this.input={value:'2'}}hasAttribute(v){return v==='data-limit-form'}getAttribute(v){return v==='action'?'/enderecos':null}}
 const form=new FakeForm();const select=(s,f)=>s.startsWith('button')?f.button:s==='.limit-status'?f.status:f.input;
 const fetch=async(url)=>{requested=url;return {ok:true}};class FakeFormData{constructor(f){this.form=f}}
 new Function('document','HTMLFormElement','$','fetch','FormData','toast',uiScript.slice(start,end))(document,FakeForm,select,fetch,FakeFormData,()=>{});
 let prevented=false;await submit({target:form,preventDefault(){prevented=true}});assert.equal(requested,'/enderecos');assert.equal(prevented,true);assert.equal(form.status.textContent,'Salvo');assert.equal(form.button.disabled,false);
});

test('nome opcional pode ser salvo, removido e exige um endereço da fonte',async()=>{
 const writes=[];const e={DB:{prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){return sql.includes('SELECT url FROM source_urls') && this.args[1]==='https://one'?{url:this.args[1]}:null},async run(){writes.push({sql,args:this.args})}}}}};
 const f=new FormData();f.set('source','teste');f.set('action','address_name');f.set('url','https://one');f.set('address_name','  Ofertas de eletrônicos  ');
 let r=await manageSource(request(f),e);assert.equal(r.status,303);assert.match(r.headers.get('Location'),/r=name/);assert.deepEqual(writes[0].args,['teste','https://one','Ofertas de eletrônicos']);
 f.set('address_name','   ');r=await manageSource(request(f),e);assert.equal(r.status,303);assert.match(writes[1].sql,/DELETE FROM source_url_names/);
 f.set('url','https://outro');assert.equal((await manageSource(request(f),e)).status,404);f.set('url','https://one');f.set('address_name','x'.repeat(121));assert.equal((await manageSource(request(f),e)).status,400);assert.equal(writes.length,2);
});

test('lista exibe nome existente escapado e campo opcional para edição',async()=>{
 const sourcesCode=(await read('sources')).replace("'./admin'",JSON.stringify(admin));const {sourcesPage}=await import(uri(sourcesCode));
 const e={DB:{prepare(sql){return {bind(){return this},async first(){return {name:'teste',enabled:1,total:1,active:1,custom:1,max_offers:0}},async all(){assert.match(sql,/source_url_names/);return {results:[{url:'https://one',enabled:1,custom:1,max_offers:2,name:'Casa & jardim'}]}}}}}};
 const html=await (await sourcesPage(new Request('https://manager.example/fonte?source=teste'),e,{})).text();
 assert.match(html,/<details class="addr-name-edit"><summary[^>]*>Casa &amp; jardim<\/summary>/);assert.match(html,/Nome \(opcional\)/);assert.match(html,/value="Casa &amp; jardim"/);assert.match(html,/data-search="Casa &amp; jardim"/);assert.match(html,/name="action" value="address_name"/);
});
test('salva loja apenas quando endereço e loja pertencem ao cadastro',async()=>{
 const writes=[]; const e={DB:{prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){return this.args[0]==='amazon.com.br' && this.args[1]==='cuponomia' && this.args[2]==='https://www.cuponomia.com.br/desconto/amazon'?{url:this.args[2]}:null},async run(){writes.push({sql,args:this.args})}}}}};
 const f=new FormData();f.set('source','cuponomia');f.set('action','address_store');f.set('url','https://www.cuponomia.com.br/desconto/amazon');f.set('store_domain','amazon.com.br');
 assert.equal((await manageSource(request(f),e)).status,303);assert.deepEqual(writes[0].args,['amazon.com.br','cuponomia','https://www.cuponomia.com.br/desconto/amazon']);
 f.set('store_domain','inexistente');assert.equal((await manageSource(request(f),e)).status,404);assert.equal(writes.length,1);
});
test('bad words aparecem só em cupons e são salvas sem diferenciar a origem do formulário',async()=>{
 const sourcesCode=(await read('sources')).replace("'./admin'",JSON.stringify(admin));const {sourcesPage}=await import(uri(sourcesCode));let saved=[];
 const e={DB:{prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){return {value:JSON.stringify(['exclusivo'])}},async all(){return {results:[]}},async run(){saved.push(this.args)}}}}};
 let r=await sourcesPage(new Request('https://manager.example/fontes?tipo=cupons'),e,{}),html=await r.text();assert.match(html,/Bad Words/);assert.match(html,/exclusivo/);
 const f=new FormData();f.set('bad_words','exclusivo\nblack friday\nexclusivo');r=await sourcesPage(new Request('https://manager.example/fontes?tipo=cupons',{method:'POST',headers:{Origin:'https://manager.example'},body:f}),e,{});assert.equal(r.status,303);assert.deepEqual(saved[0],['couponBadWords',JSON.stringify(['exclusivo','black friday'])]);
 r=await sourcesPage(new Request('https://manager.example/fontes?tipo=descontos'),e,{});html=await r.text();assert.doesNotMatch(html,/Bad Words/);
});
