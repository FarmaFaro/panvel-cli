function coordinate(value,limit){
  if (typeof value!=='number' && (typeof value!=='string' || !value.trim())) return null;
  const n=Number(value);
  return Number.isFinite(n) && Math.abs(n)<=limit ? n : null;
}

export function point(latitude,longitude){
  const lat=coordinate(latitude,90),lon=coordinate(longitude,180);
  return lat===null || lon===null ? null : {latitude:lat,longitude:lon};
}

export async function resolveOrigin({cep,lat,lon},fetcher=fetch){
  if(cep===undefined && lat===undefined && lon===undefined)return null;
  if(cep===undefined){
    const coords=point(lat,lon);
    if(!coords)throw new TypeError('Informe latitude e longitude válidas.');
    return {source:'coordinates',coordinates:coords};
  }
  if(lat!==undefined || lon!==undefined || !/^\d{5}-?\d{3}$/.test(cep))throw new TypeError('Informe um CEP brasileiro ou as duas coordenadas.');
  const response=await fetcher('https://brasilapi.com.br/api/cep/v2/'+cep.replace('-',''),{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('Consulta de CEP na BrasilAPI: HTTP '+response.status);
  const address=await response.json();
  if(!address.city || !address.state)throw new Error('O CEP não retornou município e UF.');
  const coords=address.location?.coordinates;
  return {source:'brasilapi_cep_v2',city:address.city,state:address.state,coordinates:point(coords?.latitude,coords?.longitude)};
}

function distanceKm(a,b){
  const rad=Math.PI/180;
  const h=Math.sin((b.latitude-a.latitude)*rad/2)**2+
    Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((b.longitude-a.longitude)*rad/2)**2;
  return 6371.0088*2*Math.asin(Math.sqrt(Math.min(1,h)));
}

export function rankStores(stores,origin,scope){
  const rows=stores.map(row=>{
    const coords=point(row.address?.latitude,row.address?.longitude);
    return {...row,distanceKm:coords && origin.coordinates?distanceKm(origin.coordinates,coords):null};
  });
  rows.sort((a,b)=>(a.distanceKm??Infinity)-(b.distanceKm??Infinity));
  return {origin,scope,distanceMethod:'haversine',total:rows.length,
    withDistance:rows.filter(s=>s.distanceKm!==null).length,items:rows};
}
