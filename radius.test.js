import test from 'node:test';
import assert from 'node:assert/strict';
import {municipalitiesWithinRadius,storeDirectory} from './directory.js';
import {quoteMunicipalities,quoteStock} from './pickup.js';

const origin={source:'coordinates',coordinates:{latitude:0,longitude:0}};
const store=(id,latitude)=>({subsidiaryCode:id,address:{latitude,longitude:0}});

test('candidate municipalities cross state borders and use the nearest branch, not the town center',()=>{
  const row=(uf,city,latitude)=>({address:{uf,city,latitude,longitude:0}});
  const cities=municipalitiesWithinRadius([row('RS','Outro',1),row('RS','Açu',0.2),
    row('RS','ACU',0.1),row('SC','ACU',0),row('PR','Ignorada',null)],origin,50);
  assert.deepEqual(cities,[{state:'SC',city:'ACU'},{state:'RS',city:'ACU'}]);
});

test('quote each listed city once; filter and rank all offers before store or limit',async()=>{
  const calls=[];
  const api={cities:async()=>[{state:'RS',cities:[{name:'Açu'},{name:'B'}]}],
    async pickup(state,city){
      calls.push([state,city]);
      return city==='Açu'?[store(910001,1),store(910002,0.4),store(910004,null)]
        :[store(910003,0),store('910002',0.4),store(910005,0.2)];
    }};
  const cities=['ACU','B','C'].map(city=>({state:'RS',city}));
  const filters={origin,radiusKm:50};
  const {result,coverage}=await quoteMunicipalities(api,cities,filters);
  assert.deepEqual(calls,[['RS','Açu'],['RS','B']]);
  assert.deepEqual(coverage.map(c=>c.status),['queried','queried','not_listed']);
  assert.deepEqual(result.options.map(s=>s.id),[910003,910005,910002]);
  assert.equal(result.ranking.withoutCoordinates,1);
  assert.equal(result.ranking.total,3);
  for(const extra of [{storeId:'nearest'},{limit:1},{storeId:910003}]){
    assert.deepEqual((await quoteMunicipalities(api,cities,{...filters,...extra})).result.options.map(s=>s.id),[910003]);
  }
});

test('checkout coordinates override directory coordinates; use the directory when checkout omits them',async()=>{
  const entry=(await storeDirectory()).stores.find(row=>row.address.latitude!==null);
  const center={coordinates:entry.address};
  const cities=[{state:'RS',city:'C'}];
  const api={cities:async()=>[{state:'RS',cities:[{name:'C'}]}],
    pickup:async()=>[{subsidiaryCode:entry.subsidiaryId,address:{}}]};
  const quote=()=>quoteMunicipalities(api,cities,{origin:center,radiusKm:0.1});
  const {result}=await quote();
  assert.equal(result.options[0].distanceKm,0);
  assert.equal(result.options[0].coordinateSource,'store_directory');
  api.pickup=async()=>[store(entry.subsidiaryId,0)];
  assert.equal((await quote()).result.options.length,0);
});

test('reject an invalid radius or an ungeocoded CEP before opening Chrome; no cart for an empty area',async()=>{
  for(const radiusKm of [0,-1,NaN,Infinity]){
    await assert.rejects(quoteStock('1',{origin,radiusKm}),/raio positivo/);
  }
  await assert.rejects(quoteStock('1',{origin:{city:'A',state:'RS'},radiusKm:50}),/CEP geocodificado/);
  const result=await quoteStock('1',{origin,radiusKm:50});
  assert.equal(result.cartTouched,false);
  assert.deepEqual(result.options,[]);
});

test('a failed municipal quote carries its city and does not return the successful prefix',async()=>{
  const cities=['A','B'].map(city=>({city,state:'RS'}));
  const api={cities:async()=>[{state:'RS',cities:[{name:'A'},{name:'B'}]}],
    async pickup(state,city){if(city==='B')throw Error('HTTP 503');return [store(1,0)];}};
  await assert.rejects(quoteMunicipalities(api,cities,{origin,radiusKm:50}),/B\/RS.*503/);
});
