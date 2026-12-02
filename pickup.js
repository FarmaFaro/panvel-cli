import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {municipalitiesWithinRadius,nearbyStores,rankPickupOptions,sameCity,storeDirectory} from './directory.js';

import {cartClient} from './cart-api.js';
import {lockedCart,recoverCheckpoint,transact} from './cart-transaction.js';
import {point} from './geo.js';

const site='https://www.panvel.com';
const cart=site+'/panvel/checkout/cesta';
const shipping=site+'/panvel/checkout/entrega';
const directory=()=>process.env.PANVEL_PROFILE || join(homedir(),'.panvel-cli','chrome');
const urlMatches=path=>response=>new URL(response.url()).origin===site && new URL(response.url()).pathname===path && response.ok();

export async function openProfile(profile=directory()){
  await mkdir(profile,{recursive:true,mode:0o700});
  // Panvel sends session expiry as Brasília local time without a UTC offset.
  return chromium.launchPersistentContext(profile,{channel:'chrome',headless:false,timezoneId:'America/Sao_Paulo'});
}

export async function login(){
  const context=await openProfile();
  try{
    const page=context.pages()[0] ?? await context.newPage();
    await page.goto(site+'/panvel/login/entrar?aposLogin=checkout%2Fcesta',{waitUntil:'domcontentloaded'});
    console.error('Entre no Chrome da CLI. Para entrar por e-mail, use RECEBER CÓDIGO DE ACESSO e siga as etapas no site.');
    await page.waitForURL(url=>url.origin===site && url.pathname===new URL(cart).pathname,{timeout:0});
    const api=await cartClient(page);
    await api.read();
  }finally{await context.close();}
}

export async function prepareCart(){
  const context=await openProfile();
  try{
    const page=context.pages()[0] ?? await context.newPage();
    await page.goto(cart,{waitUntil:'domcontentloaded'});
    console.error('Prepare a cesta no site e feche esta aba ao terminar.');
    if(!page.isClosed()) await page.waitForEvent('close',{timeout:0});
  }finally{await context.close();}
}

function quantities(items){
  const counts=new Map();
  for(const item of items){
    const sku=String(item.panvelCode);
    if(!/^\d+$/.test(sku)||!Number.isSafeInteger(item.quantity)||item.quantity<1)throw new TypeError('SKU ou quantidade inválidos.');
    counts.set(sku,(counts.get(sku)??0)+item.quantity);
  }
  return counts;
}

export function matchesCart(items,requested){
  const observed=quantities(items),wanted=quantities(requested);
  return wanted.size>0 && wanted.size===observed.size && [...wanted].every(([id,n])=>observed.get(id)===n);
}

export function pickupOptions(stores){
  return stores.map(store=>{
    const text=String(store.description??'').trim();
    const promiseText=text.replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/\s+/g,' ').trim();
    const immediate=/retire a partir de \d+ minutos após a confirmação do pagamento/i.test(promiseText);
    const scheduled=/retire .*\(\d{2}\/\d{2}\).*a partir das? \d{1,2}:\d{2}/i.test(promiseText);
    return {id:store.subsidiaryCode,name:store.friendlyName,address:store.address,isOpen:store.isOpen,
      timing:scheduled?'scheduled':immediate && !store.stockDeviation?'after_payment':'unconfirmed',
      promise:text || null,promiseText:promiseText || null,deadline:store.deadline??null,branchQuantity:null};
  });
}

const amount=value=>Number.isFinite(value) && value>=0 ? value : null;

export function quotePrices(lines,totals={}){
  return {
    currency:'BRL',
    source:'cart_delivery',
    lines:lines.map(item=>({
      panvelCode:String(item.panvelCode),quantity:item.quantity,name:item.productName??null,
      seller:item.soldBy??null,originalUnitPrice:amount(item.originalPrice),
      promotionalUnitPrice:amount(item.discount?.dealPrice),lineTotal:amount(item.total)
    })),
    originalSubtotal:amount(totals?.subtotal),discounts:amount(totals?.discounts),total:amount(totals?.total)
  };
}

function deliveryLines(data,requested){
  const groups=data?.deliveryOptions;
  if(!Array.isArray(groups)||groups.length!==1||!Array.isArray(groups[0].items))throw new Error('Expedição dividida ou cesta sem itens confirmados.');
  const lines=groups[0].items;
  if(!matchesCart(lines,requested))throw new Error('A composição da cesta difere dos SKUs e quantidades solicitados.');
  return lines;
}

async function rankedOptions(stores,{origin,storeId,limit,radiusKm}){
  let options=pickupOptions(stores);
  const ranked=origin?await rankPickupOptions(options,origin):null;
  if(ranked)options=ranked.items;
  let ranking=ranked && {origin,scope:ranked.scope,distanceMethod:ranked.distanceMethod,total:ranked.total,
    withDistance:ranked.withDistance,snapshotAt:ranked.snapshotAt};
  if(radiusKm!==undefined){
    const seen=new Set(), inside=[];
    let withoutCoordinates=0;
    // Ranked options with coordinates precede unlocated duplicates.
    for(const option of options){
      if(option.id==null || String(option.id).trim()==='')throw new Error('Filial sem ID na resposta de retirada.');
      const id=String(option.id);
      if(seen.has(id))continue;
      seen.add(id);
      if(option.distanceKm===null)withoutCoordinates++;
      else if(option.distanceKm<=radiusKm)inside.push(option);
    }
    options=inside;
    ranking={...ranking,scope:'checkout_pickup_radius',radiusKm,total:inside.length,
      withDistance:inside.length,withoutCoordinates};
  }
  if(storeId==='nearest')options=options.filter(s=>s.distanceKm!==null).slice(0,1);
  else if(storeId!==undefined)options=options.filter(s=>String(s.id)===String(storeId));
  if(limit!==undefined)options=options.slice(0,limit);
  return {...(ranking && {ranking}),options};
}

export async function quoteMunicipalities(api,municipalities,filters){
  const states=await api.cities();
  const stores=[],coverage=[];
  for(const {state,city} of municipalities){
    const listed=states.find(s=>s.state===state)?.cities.find(c=>sameCity(c.name,city));
    if(!listed){coverage.push({state,city,status:'not_listed'});continue;}
    try{
      const rows=await api.pickup(state,listed.name);
      stores.push(...rows);
      coverage.push({state,city:listed.name,status:'queried'});
    }catch(error){
      throw new Error('Consulta de '+listed.name+'/'+state+' falhou. '+error.message,{cause:error});
    }
  }
  const result=await rankedOptions(stores,filters);
  return {result,coverage};
}

function validateFilters({limit,storeId,origin}){
  if(limit!==undefined && (!Number.isSafeInteger(limit)||limit<1))throw new TypeError('Informe um limite positivo.');
  if(storeId!==undefined && storeId!=='nearest' && !/^[1-9]\d*$/.test(storeId))throw new TypeError('Informe um ID de filial ou nearest.');
  if(storeId==='nearest' && !origin?.coordinates)throw new TypeError('A filial mais próxima requer coordenadas ou um CEP geocodificado.');
}

// Reopen the real profile to check persistence, including recovery after a killed process.
export async function basketCheckpoint(expected){
  const context=await openProfile();
  try{
    const api=await cartClient(await context.newPage());
    return await lockedCart((await api.read()).id,store=>recoverCheckpoint(api,store,expected));
  }finally{await context.close();}
}

export async function quoteStock(input,{quantity=1,origin,storeId,limit,radiusKm,expectedCart}={}){
  const sku=String(input);
  if(!/^[1-9]\d*$/.test(sku)||!Number.isSafeInteger(Number(sku))||!Number.isSafeInteger(quantity)||quantity<1)
    throw new TypeError('Informe um SKU numérico e uma quantidade inteira positiva.');
  if(!origin || (origin.coordinates && !point(origin.coordinates.latitude,origin.coordinates.longitude)))
    throw new TypeError('Informe um CEP ou coordenadas válidas.');
  validateFilters({origin,storeId,limit});
  const filters={origin,storeId,limit,radiusKm};
  let city=origin.city,state=origin.state,municipalitySource='cep',municipalities;
  const requested=[{panvelCode:sku,quantity}];
  if(radiusKm!==undefined){
    if(!Number.isFinite(radiusKm) || radiusKm<=0)throw new TypeError('Informe um raio positivo em km.');
    if(!origin.coordinates)throw new TypeError('O raio requer um CEP geocodificado ou latitude e longitude.');
    municipalities=municipalitiesWithinRadius((await storeDirectory()).stores,origin,radiusKm);
    if(!municipalities.length){
      return {retailer:'Panvel',scope:'store_directory_radius',origin,items:requested,prices:null,
        status:'no_directory_stores_in_radius',municipalities:[],cartTouched:false,
        ...await rankedOptions([],filters)};
    }
    state=municipalities[0].state;
  }else{
    if(!city || !state){
      if(!origin.coordinates)throw new TypeError('O município ou as coordenadas da consulta são necessários.');
      const [nearest]=(await nearbyStores(origin,{limit:1})).items;
      if(!nearest || nearest.distanceKm===null)throw new Error('Nenhuma filial georreferenciada no diretório.');
      ({city,uf:state}=nearest.address);
      municipalitySource='nearest_directory_store';
    }
    municipalities=[{city,state}];
  }
  const context=await openProfile();
  try{
    const page=await context.newPage();
    const api=await cartClient(page);
    const result=await lockedCart((await api.read()).id,store=>transact(api,sku,quantity,()=>api.offer(sku,state),async()=>{
      const delivery=await api.delivery();
      const lines=deliveryLines(delivery,requested);
      const {result,coverage}=await quoteMunicipalities(api,municipalities,filters);
      const listed=coverage.some(c=>c.status==='queried');
      return {retailer:'Panvel',scope:'temporary_authenticated_cart',
        origin:radiusKm===undefined?{city:coverage[0].city,state,municipalitySource}:origin,items:requested,
        ...(radiusKm!==undefined && {municipalities:coverage}),
        status:!listed?'pickup_city_not_listed':result.ranking.total?'quoted':'no_pickup',
        prices:quotePrices(lines,delivery.cartTotals),...result};
    },store,expectedCart));
    return {...result,cartRestored:true};
  }finally{await context.close();}
}

// Reading an existing basket is safe even if quoting fails halfway. Requiring
// an exact match also prevents attributing another basket's stores to this SKU.
export async function quotePreparedCart(requested,{storeId,origin,limit}={}){
  quantities(requested);
  validateFilters({origin,storeId,limit});
  const context=await openProfile();
  try{
    const page=context.pages()[0] ?? await context.newPage();
    const deliveries=page.waitForResponse(urlMatches('/api/v3/cart/delivery'),{timeout:25000}).catch(()=>null);
    await page.goto(shipping,{waitUntil:'domcontentloaded'});
    const response=await deliveries;
    if(!response)throw new Error('Expedição indisponível. Entre com panvel login, confira o endereço e prepare a cesta no perfil da CLI.');
    const data=await response.json(),lines=deliveryLines(data,requested);
    const [result]=await Promise.all([page.waitForResponse(urlMatches('/api/v1/cart/pickup'),{timeout:25000}),page.getByRole('button',{name:/Retirada em Loja/i}).click()]);
    const {stores}=await result.json();
    if(!Array.isArray(stores))throw new Error('Resposta de retirada inválida.');
    const location=new URL(result.url()).searchParams;
    const checkoutOrigin={state:location.get('state'),city:location.get('city')};
    if(origin?.city && (!sameCity(origin.city,checkoutOrigin.city)||origin.state!==checkoutOrigin.state))throw new Error('O município do CEP difere da localidade selecionada no checkout. Confira o endereço em panvel cart.');
    return {retailer:'Panvel',scope:'authenticated_cart',origin:checkoutOrigin,items:requested,
      prices:quotePrices(lines,data.cartTotals),...await rankedOptions(stores,{origin,storeId,limit})};
  }finally{await context.close();}
}
