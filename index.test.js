import test from 'node:test';
import assert from 'node:assert/strict';
import {createCatalog,stateCode} from './index.js';
test('pages include unique regional offers and preserve conditional prices',async()=>{
  let received;
  const item={panvelCode:10,price:{pack:{quantity:2,dealPrice:9}}};
  const api=createCatalog(async(...args)=>{received=args;return {items:[item,item],totalPages:6,totalItems:30};});
  const result=await api.search('teste',{uf:'rs',page:2,limit:5});
  assert.equal(received[1].uf,'RS');assert.equal(received[2].currentPage,2);
  assert.deepEqual(result.items,[item]);assert.equal(result.totalPages,6);
});
test('rejects a mismatching SKU and an invalid UF',async()=>{
  assert.throws(()=>stateCode('QQ'));
  const api=createCatalog(async()=>({panvelCode:'123'}));
  await assert.rejects(api.product('321',{uf:'SP'}),/divergente/);
});
