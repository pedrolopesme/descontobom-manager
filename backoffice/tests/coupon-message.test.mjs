import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=await readFile(new URL('../src/coupon-message.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const {splitCouponMessages}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
test('separa quatro cupons e mantém as regras e os links correspondentes',()=>{
 const codes=['CUPOMESPECIAL25','DESCONTOEXTRA25','CUPOMNAHORA25','DESCONTOEXTRA30'];
 const text=codes.map((code,i)=>`🎟️ ${code} 👉 ${i===3?30:25}% OFF\n\nCompra mínima: R$1 | Desconto máx: R$500\n\n🔗 [https://bit.ly/teste${i}](https://bit.ly/teste${i})`).join('\n\n');
 const messages=splitCouponMessages(text);assert.equal(messages.length,4);
 messages.forEach((msg,i)=>{assert.match(msg,new RegExp(codes[i]));assert.match(msg,new RegExp(`bit\\.ly/teste${i}`));assert.match(msg,/Compra mínima: R\$1/);assert.equal(codes.filter(c=>msg.includes(c)).length,1)});
});
test('preserva envio único com link de coleta e destino explícito',()=>{
 const text='🎟️ CUPOM25 👉 25% OFF\nhttps://bit.ly/lista\nLink da loja: https://loja.example/destino';assert.deepEqual(splitCouponMessages(text),[text]);
});
test('recusa lote com cupom sem link, em vez de descartar dados',()=>{
 assert.throws(()=>splitCouponMessages('🎟️ CUPOM25 25% OFF\nhttps://bit.ly/1\n🎟️ CUPOM30 30% OFF'),/próprio link/);
});

test('compartilha a validade plural após o último link entre todos os cupons',()=>{
 const text='🎟️ CUPOM25 👉 25% OFF\nCompra mínima: R$1\n🔗 https://bit.ly/um\n\n🎟️ CUPOM30 👉 30% OFF\nCompra mínima: R$2\n🔗 https://bit.ly/dois\n\nVálidos até 04.01, enquanto durarem os estoques, em produtos elegíveis.';
 const result=splitCouponMessages(text);assert.equal(result.length,2);
 for(const item of result)assert.match(item,/Válidos até 04\.01/);
 assert.match(result[0],/bit\.ly\/um/);assert.doesNotMatch(result[0],/bit\.ly\/dois/);
});
test('mantém validades individuais separadas, antes dos respectivos links',()=>{
 const text='🎟️ PRECOSPECIALML 👉 25% OFF\nCompra mínima: R$1\nVálido até 01.01, enquanto durarem os estoques.\n🔗 https://bit.ly/um\n\n🎟️ CUPOMNAHORA30 👉 30% OFF\nCompra mínima: R$1\nVálido até 05.01, enquanto durarem os estoques.\n🔗 https://bit.ly/dois';
 const result=splitCouponMessages(text);assert.equal(result.length,2);assert.match(result[0],/01\.01/);assert.doesNotMatch(result[0],/05\.01/);assert.match(result[1],/05\.01/);assert.doesNotMatch(result[1],/01\.01/);
});
test('não compartilha observação singular do último cupom após seu link',()=>{
 const result=splitCouponMessages('🎟️ CUPOM25 👉 25%\nhttps://bit.ly/um\n🎟️ CUPOM30 👉 30%\nhttps://bit.ly/dois\nVálido até 05.01');assert.doesNotMatch(result[0],/05\.01/);assert.match(result[1],/05\.01/);
});
