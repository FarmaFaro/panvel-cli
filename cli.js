#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {openPanvel,stateCode,nearbyStores,resolveOrigin} from './index.js';

import {login,prepareCart,quotePreparedCart,quoteStock} from './pickup.js';

const usage = [
  'panvel search <termo> --uf UF [--page N --limit N]',
  'panvel product <panvelCode> ... --uf UF',
  'panvel info <panvelCode ou termo> --uf UF [--brazil]',
  'panvel compare <panvelCode ou termo> --uf UF [--brand-only] [--page N --limit N]',
  'panvel stores --uf UF --city "Cidade"',
  'panvel stores (--cep CEP | --lat LAT --lon LON | --store ID) [--limit N]',
  'panvel login', 'panvel cart',
  'panvel stock <SKU> --quantity N (--cep CEP | --lat LAT --lon LON) [--radius-km KM] [--store ID|nearest] [--limit N]',
  'panvel stock <SKU> [--min-qty N] [--store ID] (cesta preparada se não houver origem)',
  'panvel plan <SKU> ... [--quantity A=N] [--store ID]',
  'Stock e plan: [--cep CEP | --lat LAT --lon LON] [--limit N] [--store ID|nearest]',
  'Opções: --json, --headless, --help'
].join('\n');

async function main([command,...args]) {
  if(command==='--help'||args.includes('--help')) {console.log(usage);return 0;}
  const input=[];
  for(let i=0;i<args.length;i++){
    if(['--lat','--lon'].includes(args[i]) && /^-\d/.test(args[i+1]))input.push(args[i]+'='+args[++i]);
    else input.push(args[i]);
  }
  const {values, positionals} = parseArgs({args:input,allowPositionals:true,options:{
    json:{type:'boolean'},headless:{type:'boolean'},uf:{type:'string'},city:{type:'string'},page:{type:'string'},limit:{type:'string'},'radius-km':{type:'string'},'min-qty':{type:'string'},quantity:{type:'string',multiple:true},store:{type:'string'},cep:{type:'string'},lat:{type:'string'},lon:{type:'string'},brazil:{type:'boolean'},'brand-only':{type:'boolean'}
  }});
  const radiusKm=values['radius-km']===undefined?undefined:Number(values['radius-km']);
  if(radiusKm!==undefined){
    if(command!=='stock' || (!values.cep && values.lat===undefined))throw new TypeError('--radius-km requer stock e um CEP ou coordenadas.');
    if(!Number.isFinite(radiusKm) || radiusKm<=0)throw new TypeError('Informe um raio positivo em km.');
  }
  if(command==='login'){await login();return 0;}
  if(command==='cart'){await prepareCart();return 0;}
  const origin=await resolveOrigin(values);
  if(command==='stores' && (origin || values.store)){
    if(values.uf || values.city)throw new TypeError('Escolha a origem da ordenação ou o filtro por município.');
    if(values.store==='nearest' && !origin?.coordinates)throw new TypeError('Informe um CEP geocodificado ou as coordenadas.');
    const data=await nearbyStores(origin,{limit:values.store==='nearest'?1:Number(values.limit??10),storeId:values.store==='nearest'?undefined:values.store});
    if(values.json)console.log(JSON.stringify(data));
    else{
      console.log('Diretório Panvel de '+data.snapshotAt.slice(0,10)+' · '+data.directoryTotal+' filiais cadastradas.');
      if(origin && !origin.coordinates)console.log('CEP sem coordenadas. Exibindo as lojas do município.');
      console.table(data.items.map(s=>({id:s.subsidiaryId,loja:s.friendlyName,cidade:s.address.city,uf:s.address.uf,rua:s.address.streetName,número:s.address.number,km:s.distanceKm?.toFixed(3)??'—'})));
    }
    return data.items.length?0:3;
  }
  if(command==='stock'||command==='plan'){
    if(!positionals.length || command==='stock' && positionals.length!==1) throw new TypeError(usage);
    const items=positionals.map(panvelCode=>({panvelCode,quantity:Number(values['min-qty']??1)}));
    if(command==='stock' && values.quantity && (values.quantity.length!==1 || values['min-qty']!==undefined))
      throw new TypeError('Informe a quantidade uma única vez.');
    for(const line of values.quantity??[]){
      if(command==='stock' && /^\d+$/.test(line)){items[0].quantity=Number(line);continue;}
      const match=/^([A-Z])=(\d+)$/.exec(line);
      const item=match && items[match[1].charCodeAt(0)-65];
      if(!item) throw new TypeError(command==='stock'?'Use --quantity N com um inteiro positivo.':'Use --quantity A=N, B=N, etc.');
      item.quantity=Number(match[2]);
    }
    const filters={storeId:values.store,origin,radiusKm,limit:values.limit===undefined?undefined:Number(values.limit)};
    const result=command==='stock' && origin
      ? await quoteStock(items[0].panvelCode,{...filters,quantity:items[0].quantity})
      : await quotePreparedCart(items,filters);
    if(values.json) console.log(JSON.stringify(result));
    else {
      const brl=value=>value===null?'a confirmar':value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
      const location=[result.origin.city,result.origin.state].filter(Boolean).join(' / ');
      if(location)console.log(location);
      if(result.municipalities){
        const missing=result.municipalities.filter(c=>c.status==='not_listed');
        console.log('Raio de '+radiusKm+' km · '+(result.municipalities.length-missing.length)+' municípios consultados de '+result.municipalities.length+' com filial cadastrada no raio.');
        if(missing.length)console.log('Municípios ausentes no checkout: '+missing.map(c=>c.city+'/'+c.state).join(', '));
        if(result.ranking.withoutCoordinates)console.log('Filiais cotadas sem distância confirmada: '+result.ranking.withoutCoordinates);
      }
      if(result.origin.municipalitySource==='nearest_directory_store')console.log('Município consultado pela filial do diretório mais próxima das coordenadas.');
      if(result.cartRestored)console.log('Cesta original conferida após a consulta.');
      for(const row of result.prices?.lines??[]){
        console.log(row.quantity+' × '+(row.name??row.panvelCode)+' · SKU '+row.panvelCode+' · '+brl(row.lineTotal));
      }
      if(result.prices)console.log('Total informado no checkout: '+brl(result.prices.total));
      if(result.ranking)console.log('Distância em linha reta entre as opções de retirada cotadas · '+result.ranking.withDistance+' de '+result.ranking.total+' localizadas.');
      if(result.options.length) console.table(result.options.map(o=>({id:o.id,loja:o.name,...(result.municipalities && {município:o.address?.city,uf:o.address?.state}),endereço:[o.address?.streetType,o.address?.street,o.address?.number].filter(Boolean).join(' '),retirada:o.promiseText,...(result.ranking && {km:o.distanceKm?.toFixed(3)??'—'})})));
      else if(result.status==='no_directory_stores_in_radius')console.log('Nenhuma filial cadastrada neste raio.');
      else if(result.status==='pickup_city_not_listed')console.log('A Panvel não listou o município consultado para retirada.');
      else if(values.store && result.ranking?.total)console.log('Nenhuma das opções cotadas corresponde ao filtro de filial.');
      else console.log('O checkout não ofereceu retirada para esta seleção.');
    }
    return result.options.length?0:3;
  }
  if(!['search','compare','product','info','stores'].includes(command) || (command==='stores'?!values.city:!positionals.length)) throw new TypeError(usage);
  const options={uf:stateCode(values.uf),page:Number(values.page??1),limit:Number(values.limit??(command==='info'?8:24))};
  const client=await openPanvel({headless:values.headless});
  try {
    let result,rows;
    if(command==='stores') result=rows=await client.stores({...options,city:values.city});
    else if(command==='info'){
      result=await client.info([positionals.join(' ')],{...options,brazil:values.brazil});
      if(values.json)console.log(JSON.stringify(result));else console.dir(result,{depth:null});
      return result.results[0].status==='source_failed'?2:result.results[0].status==='matches'?0:3;
    }else if(command==='compare'){
      result=await client.compare(positionals.join(' '),{...options,includeGenerics:!values['brand-only']});
      if(values.json)console.log(JSON.stringify(result));
      else{
        console.log(result.status==='choose_reference'?'Escolha o SKU da apresentação para comparar.':result.status);
        if(result.missingFields?.length)console.log('Campos a confirmar: '+result.missingFields.join(', '));
        console.table((result.candidates??result.products??[]).map(p=>({sku:p.sku,nome:p.name,EAN:p.gtin,preço:p.currentPrice})));
      }
      return result.status==='matches'?0:result.status==='source_failed'?2:3;
    }else if(command==='product'){
      rows=[];
      for(const sku of positionals) rows.push(await client.product(sku,options));
      result=rows;
    }else{
      result=await client.search(positionals.join(' '),options);
      rows=result.items;
    }
    if(values.json) console.log(JSON.stringify(result));
    else if(command==='stores') console.table(rows.map(s=>({id:s.subsidiaryId,loja:s.friendlyName,rua:s.address?.streetName,numero:s.address?.number,abre:s.openingTime,fecha:s.closeTime})));
    else console.table(rows.filter(Boolean).map(p=>({sku:p.panvelCode,nome:p.name,normal:p.originalPrice??p.price?.originalPrice,oferta:p.discount?.dealPrice??p.price?.dealPrice,quantidadePromocional:p.price?.pack?.quantity,precoDoPacote:p.price?.pack?.dealPrice})));
    return rows.length && rows.every(Boolean)?0:3;
  }finally{await client.close();}
}
main(process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(error=>{
  console.error(error.message);process.exitCode=error instanceof TypeError||error.code?.startsWith('ERR_PARSE_ARGS')?1:2;
});
