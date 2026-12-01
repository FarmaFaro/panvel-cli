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

import {matchesCart,pickupOptions,quotePrices} from './pickup.js';
test('quote requires an exact match including quantities and unexpected lines',()=>{
  const a={panvelCode:15,quantity:2}, b={panvelCode:16,quantity:1};
  assert.equal(matchesCart([a,b],[b,a]),true);
  assert.equal(matchesCart([a,b],[a]),false);
  assert.equal(matchesCart([a],[{...a,quantity:1}]),false);
});
test('a future store date takes priority over a 30 minute deadline',()=>{
  const [result]=pickupOptions([{subsidiaryCode:31,description:'Retire sábado (05/12) a partir das 19:00',deadline:{time:30,unit:'MINUTES'}}]);
  assert.equal(result.timing,'scheduled');assert.equal(result.branchQuantity,null);
});

test('checkout prices keep the amount for the entire line and distinguish zero from missing',()=>{
  const result=quotePrices([
    {panvelCode:17,quantity:2,originalPrice:10,discount:{dealPrice:8},total:16,soldBy:'Panvel'},
    {panvelCode:19,quantity:1,total:0},
  ],{subtotal:20,discounts:4,total:16});
  assert.equal(result.lines[0].lineTotal,16);
  assert.equal(result.lines[0].promotionalUnitPrice,8);
  assert.equal(result.lines[1].lineTotal,0);
  assert.equal(result.lines[1].originalUnitPrice,null);
  assert.equal(result.total,16);
  assert.equal(quotePrices([],null).total,null);
});
