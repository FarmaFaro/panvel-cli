import {readFile} from 'node:fs/promises';
import {point,rankStores} from './geo.js';

const location=new URL('./data/stores.json',import.meta.url);
let snapshot;
export async function storeDirectory(){
  if(!snapshot)snapshot=JSON.parse(await readFile(location,'utf8'));
  return snapshot;
}

const cityKey=value=>String(value??'').normalize('NFD').replace(/\p{M}+/gu,'').toUpperCase().trim();
export function sameCity(a,b){
  return cityKey(a)===cityKey(b);
}

export async function nearbyStores(origin,{limit=10,storeId}={}){
  if(!Number.isSafeInteger(limit)||limit<1)throw new TypeError('Informe um limite positivo.');
  const index=await storeDirectory();
  let rows=index.stores;
  if(storeId!==undefined)rows=rows.filter(row=>String(row.subsidiaryId)===String(storeId));
  if(origin && !origin.coordinates){
    rows=rows.filter(row=>row.address.uf===origin.state && sameCity(row.address.city,origin.city));
  }
  const result=rankStores(rows,origin??{source:'store_id',coordinates:null},origin && !origin.coordinates?'cep_municipality':'national_store_directory');
  return {...result,snapshotAt:index.retrievedAt,source:index.source,directoryTotal:index.total,items:result.items.slice(0,limit)};
}

// Each town is queried once, even if several of its branches lie inside the circle.
export function municipalitiesWithinRadius(stores,origin,radiusKm){
  const municipalities=new Map();
  for(const row of rankStores(stores,origin,'national_store_directory').items){
    if(row.distanceKm===null || row.distanceKm>radiusKm)break;
    const {uf:state,city}=row.address;
    const key=state+'/'+cityKey(city);
    if(!municipalities.has(key))municipalities.set(key,{state,city});
  }
  return [...municipalities.values()];
}

export async function rankPickupOptions(options,origin){
  const directory=await storeDirectory();
  const coordsById=new Map(directory.stores.map(s=>[String(s.subsidiaryId),s.address]));
  const rows=options.map(s=>{
    if(point(s.address?.latitude,s.address?.longitude))return {...s,coordinateSource:'checkout'};
    const address=coordsById.get(String(s.id));
    const coords=point(address?.latitude,address?.longitude);
    return {...s,address:{...s.address,...coords},coordinateSource:coords?'store_directory':null};
  });
  const ranked=rankStores(rows,origin,'checkout_pickup_options');
  return {...ranked,snapshotAt:directory.retrievedAt};
}
