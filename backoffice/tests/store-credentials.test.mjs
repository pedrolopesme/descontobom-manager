import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
// A aba "Vitrine no site" fica em ./storefront (catálogo do site); aqui só a página de leitura importa.
const storefront='data:text/javascript;base64,'+Buffer.from("export const TABS_CSS='';export const storeTabs=()=>'';export const storesTabs=()=>'';export const storeFrame=(m,c)=>c;export const storeVitrine=async()=>new Response('vitrine');export const storeCategoriesPage=async()=>new Response('categorias');").toString('base64');
const read=async n=>compile(await readFile(new URL('../src/'+n+'.ts',import.meta.url),'utf8'));
const creds=uri(await read('store-credentials')),admin=uri(await read('admin')),images=uri(await read('image-sources')),timings=uri(await read('store-vision-timings'));
const code=(await read('store-settings')).replace("'./store-credentials'",JSON.stringify(creds)).replace("'./admin'",JSON.stringify(admin)).replace("'./image-sources'",JSON.stringify(images)).replace("'./store-vision-timings'",JSON.stringify(timings)).replace("'./storefront'",JSON.stringify(storefront));
const {storeSettings}=await import(uri(code));
const key=btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
function env(){const writes=[];return {writes,SETTINGS_ENCRYPTION_KEY:key,DB:{prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},async first(){return {domain:'shopee.com.br',name:'Shopee',max_products:0,window_minutes:60,vision_mode:null,vision_timings:null}},async all(){return {results:[]}}}},async batch(stmts){writes.push(...stmts)}}}}
function post(fields){const form=new FormData();for(const [k,v] of Object.entries({maxProducts:'0',windowMinutes:'60',visionMode:'default',...fields}))form.set(k,v);for(const v of ['api','opengraph','screenshot'])form.append('imageOrder',v);form.append('imageEnabled','api');return new Request('https://manager.example/loja?domain=shopee.com.br',{method:'POST',headers:{Origin:'https://manager.example'},body:form})}
test('loja oferece campos sem revelar credenciais',async()=>{const e=env(),r=await storeSettings(new Request('https://manager.example/loja?domain=shopee.com.br'),e,{}),html=await r.text();assert.match(html,/Credenciais da API da loja/);assert.match(html,/credential_app_secret/);assert.doesNotMatch(html,/value="segredo/)});
test('salva credencial criptografada e mantém valor ao deixar em branco',async()=>{const e=env(),r=await storeSettings(post({credential_app_secret:'segredo-de-teste'}),e,{});assert.equal(r.status,303);const saved=e.writes.find(s=>s.args[0]==='storeCredential:shopee.com.br:app_secret');assert.ok(saved);assert.notEqual(saved.args[1],'segredo-de-teste');const [iv,data]=saved.args[1].split('.').map(s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)));const k=await crypto.subtle.importKey('raw',Uint8Array.from(atob(key),c=>c.charCodeAt(0)),'AES-GCM',false,['decrypt']);assert.equal(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},k,data)),'segredo-de-teste');const e2=env();await storeSettings(post({credential_app_secret:''}),e2,{});assert.ok(!e2.writes.some(s=>s.args[0]==='storeCredential:shopee.com.br:app_secret'))});
test('remover credencial e recusar alteração sem chave de criptografia',async()=>{const e=env();assert.equal((await storeSettings(post({clear_credential_app_secret:'1'}),e,{})).status,303);assert.ok(e.writes.some(s=>s.sql.startsWith('DELETE FROM app_settings')&&s.args[0].endsWith(':app_secret')));const e2=env();delete e2.SETTINGS_ENCRYPTION_KEY;assert.equal((await storeSettings(post({credential_app_secret:'novo'}),e2,{})).status,503);assert.equal(e2.writes.length,0)});
test('sincronização autenticada devolve credenciais apenas para Spider ativa',async()=>{
 const {encryptStoreCredential}=await import(creds),cipher=await encryptStoreCredential('segredo-de-teste',key);
 const spiderCode=(await read('spiders')).replace("'./store-credentials'",JSON.stringify(creds)).replace("'./admin'",JSON.stringify(admin)).replace("'./image-sources'",JSON.stringify(images)).replace("import qrcode from 'qrcode-generator';",'const qrcode = () => { throw Error("not used") };');
 const {spiderApi}=await import(uri(spiderCode));let active=true;
 const db={prepare(sql){return {bind(){return this},async first(){return active?{id:'1',name:'Tablet',enabled:1}:null},async all(){return {results:sql==='SELECT key,value FROM app_settings'?[{key:'storeCredential:shopee.com.br:app_secret',value:cipher}]:[]}},async run(){return {meta:{changes:1}}}}}};
 const req=new Request('https://manager.example/api/spider/config',{headers:{'x-api-key':'123e4567-e89b-42d3-a456-426614174000'}});
 const r=await spiderApi(req,{DB:db,SETTINGS_ENCRYPTION_KEY:key});assert.equal(r.status,200);assert.equal((await r.json()).store_credentials['shopee.com.br'].app_secret,'segredo-de-teste');active=false;assert.equal((await spiderApi(req,{DB:db,SETTINGS_ENCRYPTION_KEY:key})).status,401);
});
test('configuração de rolagens é salva por loja sem alterar os tempos',async()=>{
 const e=env();assert.equal((await storeSettings(post({visionScrollCount:'7',settleMinMs:'25'}),e,{})).status,303);
 const saved=e.writes.find(s=>s.sql.startsWith('INSERT INTO store_options'));assert.deepEqual(JSON.parse(saved.args[4]),{settleMinMs:25000,visionScrollCount:7});
 const e2=env();assert.equal((await storeSettings(post({visionScrollCount:'11'}),e2,{})).status,400);assert.equal(e2.writes.length,0);
});
test('oferece e salva a leitura por extensão sem alterar o esquema de lojas',async()=>{const e=env();const get=await storeSettings(new Request('https://manager.example/loja?domain=shopee.com.br'),e,{});assert.match(await get.text(),/Extensão do Navegador/);const r=await storeSettings(post({visionMode:'extension'}),e,{});assert.equal(r.status,303);assert.ok(e.writes.some(x=>x.args[0]==='storeReadingMethod:shopee.com.br'&&x.args[1]==='extension'));});
