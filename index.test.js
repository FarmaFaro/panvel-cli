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

import {rankStores,resolveOrigin} from './geo.js';
import {storeDirectory,nearbyStores} from './directory.js';
import {catalogOffer,medicationQueries} from './medications.js';

test('distance ranking preserves zero and puts unknown coordinates last',async()=>{
  const origin=await resolveOrigin({lat:'-30',lon:'-51'});
  const rows=[{id:'unknown',address:{latitude:'',longitude:null}},{id:'far',address:{latitude:-30.1,longitude:-51}},{id:'here',address:{latitude:-30,longitude:-51}}];
  const ranked=rankStores(rows,origin,'test');
  assert.deepEqual(ranked.items.map(s=>s.id),['here','far','unknown']);
  assert.equal(ranked.items[0].distanceKm,0);
  assert.equal(ranked.items[2].distanceKm,null);
  assert.equal(ranked.withDistance,2);
  await assert.rejects(resolveOrigin({lat:'',lon:2}),/latitude/);
  await assert.rejects(resolveOrigin({cep:'00000-000',lat:0,lon:0}),/CEP/);
});

test('distributed directory has unique branches and returns the selected branch at zero distance',async()=>{
  const data=await storeDirectory();
  assert.equal(data.total,new Set(data.stores.map(s=>s.subsidiaryId)).size);
  const located=data.stores.filter(s=>s.address.latitude!==null && s.address.longitude!==null);
  assert.equal(data.withCoordinates,located.length);
  const s=located[0];
  const result=await nearbyStores({source:'coordinates',coordinates:s.address},{storeId:s.subsidiaryId});
  assert.equal(result.items[0].distanceKm,0);
  assert.equal(result.directoryTotal,data.total);
});

test('an ungeocoded CEP retains the municipality and never reports a false nearest branch',async()=>{
  const origin=await resolveOrigin({cep:'00000-000'},async()=>({ok:true,json:async()=>({city:'Porto Alegre',state:'RS',location:{coordinates:{}}})}));
  assert.equal(origin.coordinates,null);
  const data=await nearbyStores(origin);
  assert.equal(data.scope,'cep_municipality');
  assert.ok(data.items.length>0 && data.items.every(s=>s.address.city==='PORTO ALEGRE' && s.distanceKm===null));
});

test('ambiguous packs require a selection; catalog pricing keeps quantity promotions separate',async()=>{
  const items=[{panvelCode:1,name:'Produto 500mg',price:{originalPrice:10,dealPrice:9,pack:{quantity:2,dealPrice:7}}},{panvelCode:2,name:'Produto 750mg',price:{originalPrice:5}}];
  const q=medicationQueries({search:async()=>({totalPages:1,items})});
  const result=await q.compare('produto',{uf:'RS'});
  assert.equal(result.status,'choose_reference');
  assert.deepEqual(result.candidates.map(p=>p.sku),['2','1']);
  const row=catalogOffer(items[0],'RS');
  assert.equal(row.currentPrice,9);
  assert.equal(row.conditionalOffer.quantity,2);
});
