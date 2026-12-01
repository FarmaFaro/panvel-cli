import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {rankPickupOptions,sameCity} from './directory.js';

const site='https://www.panvel.com';
const cart=site+'/panvel/checkout/cesta';
const shipping=site+'/panvel/checkout/entrega';
const directory=()=>process.env.PANVEL_PROFILE || join(homedir(),'.panvel-cli','chrome');
const urlMatches=path=>response=>new URL(response.url()).origin===site && new URL(response.url()).pathname===path && response.ok();

async function openProfile(){
  await mkdir(directory(),{recursive:true,mode:0o700});
  return chromium.launchPersistentContext(directory(),{channel:'chrome',headless:false});
}

export async function login(){
  const context=await openProfile();
  try{
    const page=context.pages()[0] ?? await context.newPage();
    await page.goto(site+'/panvel/login/entrar?aposLogin=checkout%2Fcesta',{waitUntil:'domcontentloaded'});
    console.error('Entre no Chrome da CLI. Para entrar por e-mail, use RECEBER CÓDIGO DE ACESSO e siga as etapas no site.');
    await page.waitForURL(url=>url.origin===site && url.pathname===new URL(cart).pathname,{timeout:0});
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
    const immediate=/retire a partir de \d+ minutos após a confirmação do pagamento/i.test(text);
    const scheduled=/retire .*\(\d{2}\/\d{2}\).*a partir das? \d{1,2}:\d{2}/i.test(text);
    return {id:store.subsidiaryCode,name:store.friendlyName,address:store.address,isOpen:store.isOpen,
      timing:scheduled?'scheduled':immediate && !store.stockDeviation?'after_payment':'unconfirmed',
      promise:text || null,deadline:store.deadline??null,branchQuantity:null};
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

// Reading an existing basket is safe even if quoting fails halfway. Requiring
// an exact match also prevents attributing another basket's stores to this SKU.
export async function quotePreparedCart(requested,{storeId,origin,limit}={}){
  quantities(requested);
  if(limit!==undefined && (!Number.isSafeInteger(limit)||limit<1))throw new TypeError('Informe um limite positivo.');
  if(storeId==='nearest' && !origin?.coordinates)throw new TypeError('A filial mais próxima requer coordenadas ou um CEP geocodificado.');
  const context=await openProfile();
  try{
    const page=context.pages()[0] ?? await context.newPage();
    const deliveries=page.waitForResponse(urlMatches('/api/v3/cart/delivery'),{timeout:25000}).catch(()=>null);
    await page.goto(shipping,{waitUntil:'domcontentloaded'});
    const response=await deliveries;
    if(!response)throw new Error('Expedição indisponível. Entre com panvel login, confira o endereço e prepare a cesta no perfil da CLI.');
    const data=await response.json(),groups=data.deliveryOptions;
    if(!Array.isArray(groups)||groups.length!==1||!Array.isArray(groups[0].items))throw new Error('Expedição dividida ou cesta sem itens confirmados.');
    if(!matchesCart(groups[0].items,requested))throw new Error('A composição da cesta difere dos SKUs e quantidades solicitados.');
    const [result]=await Promise.all([page.waitForResponse(urlMatches('/api/v1/cart/pickup'),{timeout:25000}),page.getByRole('button',{name:/Retirada em Loja/i}).click()]);
    const {stores}=await result.json();
    if(!Array.isArray(stores))throw new Error('Resposta de retirada inválida.');
    const location=new URL(result.url()).searchParams;
    const checkoutOrigin={state:location.get('state'),city:location.get('city')};
    if(origin?.city && (!sameCity(origin.city,checkoutOrigin.city)||origin.state!==checkoutOrigin.state))throw new Error('O município do CEP difere da localidade selecionada no checkout. Confira o endereço em panvel cart.');
    let options=pickupOptions(stores);
    const ranked=origin?await rankPickupOptions(options,origin):null;
    if(ranked)options=ranked.items;
    if(storeId==='nearest')options=options.filter(s=>s.distanceKm!==null).slice(0,1);
    else if(storeId!==undefined)options=options.filter(s=>String(s.id)===String(storeId));
    if(limit!==undefined)options=options.slice(0,limit);
    return {retailer:'Panvel',scope:'authenticated_cart',
      origin:checkoutOrigin,
      ...(ranked && {ranking:{origin,scope:ranked.scope,distanceMethod:ranked.distanceMethod,total:ranked.total,withDistance:ranked.withDistance,snapshotAt:ranked.snapshotAt}}),
      items:requested,prices:quotePrices(groups[0].items,data.cartTotals),options};
  }finally{await context.close();}
}
