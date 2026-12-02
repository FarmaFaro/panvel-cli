import {readFile, writeFile, rename, rm} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {openPanvel} from '../index.js';
import {point} from '../geo.js';

export async function saveDirectory(target, catalog) {
  try {
    const {retrievedAt, ...previous} = JSON.parse(await readFile(target, 'utf8'));
    if (isDeepStrictEqual(previous, catalog)) return false;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const {stores, ...metadata} = catalog;
  const header = JSON.stringify({retrievedAt: new Date().toISOString(), ...metadata}, null, 2);
  const rows = stores.map(store => '    ' + JSON.stringify(store)).join(',\n');
  const json = header.slice(0, -1) + ',\n  "stores": [\n' + rows + '\n  ]\n}\n';
  const temporary = new URL('./stores-' + randomUUID() + '.tmp', target);
  try {
    await writeFile(temporary, json, {flag:'wx'});
    await rename(temporary, target);
  } finally {
    await rm(temporary, {force:true});
  }
  return true;
}

async function refreshStores(api) {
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
  const catalog={source:'https://www.panvel.com/panvel/nossas-lojas',
    total:records.length,withCoordinates:records.filter(s=>s.address.latitude!==null).length,
    municipalities:municipalities.sort((a,b)=>a.state.localeCompare(b.state)||a.city.localeCompare(b.city)),
    stores:records};
  const changed=await saveDirectory(new URL('../data/stores.json', import.meta.url), catalog);
  console.log(municipalities.length,'municípios;',catalog.total,'filiais;',catalog.withCoordinates,'com coordenadas.');
  console.log(changed ? 'Cadastro atualizado.' : 'Cadastro sem alterações.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api=await openPanvel();
  try {
    await refreshStores(api);
  } finally {
    await api.close();
  }
}
