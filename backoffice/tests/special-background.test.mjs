import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpecial, updateSpecial, SpecialValidationError } from '../src/mcp-specials.ts';
import { checkSpecialMedia } from '../src/specials.ts';

function setup() {
  const calls = [];
  const page = { id: 9, slug: 'teste', status: 'draft', updated_at: '2026-01-01T00:00:00.000Z' };
  const db = { prepare(sql) { return { sql, bind(...args) { this.args=args; return this; }, async first() { if (sql.startsWith('SELECT 1')) return null; if (sql.startsWith('SELECT id FROM')) return { id: 9 }; return page; }, async run() { calls.push(this); return { meta: { changes: 1 } }; } }; }, async batch(statements) { calls.push(...statements); return statements.map(() => ({meta:{changes:1}})); } };
  return { env: { CATALOG_DB: db }, calls };
}
test('MCP cria página com fundo e parâmetros independentes', async () => {
  const {env,calls}=setup();
  await createSpecial(env, {title:'Teste',description:'Descrição',groups:[{name:'Lista',items:[]}],page_background_color:'#f2e9ed',page_background_image_url:'/midia/especiais/padrao.webp',page_background_repeat:'repeat',page_background_position_x:'right',page_background_position_y:'bottom'});
  const insert=calls.find(c=>c.sql.startsWith('INSERT INTO special_pages'));
  assert.ok(insert.sql.includes('page_background_image_url'));
  assert.deepEqual(insert.args.slice(-5),['#f2e9ed','/midia/especiais/padrao.webp','repeat','right','bottom']);
  assert.equal((insert.sql.match(/\?/g)||[]).length,insert.args.length);
});
test('MCP atualiza parcialmente e rejeita parâmetros ou URL externos', async () => {
  const {env,calls}=setup();
  await updateSpecial(env,{page_id:9,page_background_color:'',page_background_repeat:'no-repeat',page_background_position_y:'top'});
  assert.match(calls[0].sql,/page_background_color=\?/);
  assert.doesNotMatch(calls[0].sql,/page_background_image_url=/);
  assert.deepEqual(calls[0].args.slice(0,3),[null,'no-repeat','top']);
  await assert.rejects(updateSpecial(env,{page_id:9,page_background_position_x:'outside'}),SpecialValidationError);
  await assert.rejects(updateSpecial(env,{page_id:9,page_background_image_url:'https://exemplo.com/fundo.png'}),SpecialValidationError);
  await assert.rejects(updateSpecial(env,{page_id:9,page_background_color:'red'}),SpecialValidationError);
});
test('imagem de fundo valida o conteúdo e o limite de tamanho', () => {
  assert.equal(checkSpecialMedia('background',new Uint8Array(500*1024+1)).ok,false);
  assert.equal(checkSpecialMedia('background',new Uint8Array([1,2,3])).ok,false);
});
