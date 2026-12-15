import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const read=async name=>compile(await readFile(new URL('../src/'+name+'.ts',import.meta.url),'utf8'));
const admin=uri(await read('admin')),images=uri(await read('image-sources'));
const code=(await read('spiders')).replace("'./store-credentials'",JSON.stringify(uri(await read('store-credentials')))).replace("'./admin'",JSON.stringify(admin)).replace("'./image-sources'",JSON.stringify(images)).replace("import qrcode from 'qrcode-generator';",'const qrcode = () => { throw Error("not used") };');
const {spiders}=await import(uri(code));
const id='123e4567-e89b-42d3-a456-426614174000';
function env(){const writes=[];const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('LEFT JOIN spider_control'))return {id,name:'Tablet <A9>',enabled:1,created_at:'2026-12-13T12:00:00.000Z',last_seen:null,command:null,reported_state:null,reported_at:null,has_key:1};return null},async all(){return {results:[{id:2,name:'Manhã',days:'[1,3]',time:'09:00',enabled:1}]}},async run(){writes.push({sql,args:this.args});return {meta:{changes:1}}}}}};return {DB:db,writes}}
test('detalhes exibem dados, ações, configurações compartilhadas e agenda',async()=>{const e=env();const r=await spiders(new Request('https://manager.example/spiders/detalhes?id='+id),e,{});const html=await r.text();assert.equal(r.status,200);assert.match(html,/Tablet &lt;A9&gt;/);assert.match(html,/Manhã/);assert.match(html,/09:00/);assert.match(html,/Configurações compartilhadas/);assert.match(html,new RegExp('/spiders/logs\\?spider='+id));assert.match(html,/Iniciar crawlers/)});
test('renomear valida origem e mantém usuário na página individual',async()=>{const e=env(),f=new FormData();f.set('id',id);f.set('name',' Tablet novo ');const req=origin=>new Request('https://manager.example/spiders/nome',{method:'POST',headers:{Origin:origin},body:f});assert.equal((await spiders(req('https://evil.example'),e,{})).status,403);const response=await spiders(req('https://manager.example'),e,{});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/spiders/detalhes?id='+id);assert.deepEqual(e.writes[0].args,['Tablet novo',id])});
