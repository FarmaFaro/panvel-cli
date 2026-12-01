import {writeFile, rename, rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {openPanvel} from '../index.js';
import {point} from '../geo.js';

const api=await openPanvel();
const target=new URL('../data/stores.json',import.meta.url);
const temporary=new URL('./stores-'+randomUUID()+'.tmp',target);
try {
  const regions=await api.cities();
  const stores=new Map(), municipalities=[];
  for(const {state,cities} of regions){
    for(const city of new Set(cities)){
      await delay(300);
      const rows=await api.stores({uf:state,city});
      municipalities.push({state,city,count:rows.length});
      for(const row of rows){
        const address=row.address??{};
        const id=row.subsidiaryId;
        if(!Number.isSafeInteger(id) || id<1 || !row.friendlyName)throw new Error('Filial sem identidade em '+city);
        const coords=point(address.latitude,address.longitude);
        const inBrazil=coords && coords.latitude>=-34 && coords.latitude<=6 && coords.longitude>=-75 && coords.longitude<=-32;
        const record={subsidiaryId:id,friendlyName:row.friendlyName,address:{
          uf:address.uf??state,city:address.city??city,district:address.district??null,
          streetType:address.streetType??null,streetName:address.streetName??null,number:address.number??null,
          zipCode:address.zipCode==null?null:String(address.zipCode).padStart(8,'0'),
          latitude:inBrazil?coords.latitude:null,longitude:inBrazil?coords.longitude:null
        }};
        if(stores.has(id) && JSON.stringify(stores.get(id))!==JSON.stringify(record))throw new Error('Dados divergentes para a filial '+id);
        stores.set(id,record);
      }
    }
    console.log(state,cities.length,'municípios lidos;',stores.size,'IDs únicos acumulados.');
  }
  if(!stores.size)throw new Error('Diretório vazio.');
  const records=[...stores.values()].sort((a,b)=>a.subsidiaryId-b.subsidiaryId);
  const meta={retrievedAt:new Date().toISOString(),source:'https://www.panvel.com/panvel/nossas-lojas',
    total:records.length,withCoordinates:records.filter(s=>s.address.latitude!==null).length,
    municipalities:municipalities.sort((a,b)=>a.state.localeCompare(b.state)||a.city.localeCompare(b.city))};
  const json=JSON.stringify(meta,null,2).slice(0,-1)+',\n  "stores": [\n'+records.map(s=>'    '+JSON.stringify(s)).join(',\n')+'\n  ]\n}\n';
  await writeFile(temporary,json,{flag:'wx'});
  await rename(temporary,target);
  console.log(meta.total,'filiais;',meta.withCoordinates,'com coordenadas.');
}finally{await api.close();await rm(temporary,{force:true});}
