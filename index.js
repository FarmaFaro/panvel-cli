import {chromium} from 'playwright-core';
import {medicationQueries} from './medications.js';

const origin = 'https://www.panvel.com';
const states = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

export function stateCode(value) {
  const uf = String(value ?? '').toUpperCase();
  if (!states.has(uf)) throw new TypeError('Informe a UF com --uf (por exemplo, RS).');
  return uf;
}

export async function openPanvel({headless = false} = {}) {
  const browser = await chromium.launch({channel:'chrome', headless});
  try {
    const page = await browser.newPage();
    await page.goto(origin, {waitUntil:'domcontentloaded', timeout:30000});
    if (new URL(page.url()).origin !== origin) throw new Error('Origem inesperada ao abrir a Panvel.');
    async function request(path, params, body) {
      const url = new URL(path, origin);
      for (const [name,value] of Object.entries(params)) url.searchParams.set(name,value);
      if (path === '/api/v3/search') {
        await page.goto(origin,{waitUntil:'domcontentloaded'});
        const field=page.getByRole('textbox',{name:'Buscar na Panvel'});
        const searchUrl=url=>url.origin===origin && url.pathname===path;
        const submit=route=>{
          const outgoing=route.request().postDataJSON();
          return route.continue({url:url.href,postData:JSON.stringify({...outgoing,...body})});
        };
        await page.route(searchUrl,submit);
        try {
          const suggestions=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/item/search/suggestions',{timeout:8000}).catch(()=>null);
          await field.fill(body.term);
          await suggestions;
          const [response]=await Promise.all([
            page.waitForResponse(r=>searchUrl(new URL(r.url())) && r.request().method()==='POST',{timeout:25000}),
            field.press('Enter')
          ]);
          if(!response.ok()) throw new Error('Panvel HTTP '+response.status());
          return await response.json();
        } finally {await page.unroute(searchUrl,submit);}
      }
      const result = await page.evaluate(async ({url,body})=>{
        const response = await fetch(url,{
          method:body?'POST':'GET',
          headers:body?{'Content-Type':'application/json'}:{},
          body:body?JSON.stringify(body):undefined,
          signal:AbortSignal.timeout(20000)
        });
        return {status:response.status,data:response.ok?await response.json():null};
      },{url:url.href,body});
      if (result.status===404) return null;
      if (result.status!==200) throw new Error('Panvel HTTP '+result.status);
      return result.data;
    }
    return {...createCatalog(request), close:()=>browser.close()};
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export function createCatalog(request) {
  async function search(term,{uf,page=1,limit=24}={}) {
    if (!term?.trim() || !Number.isSafeInteger(page) || page<1 || !Number.isSafeInteger(limit) || limit<1 || limit>100)
      throw new TypeError('Informe termo, página positiva e limite de 1 a 100.');
    uf=stateCode(uf);
    const data=await request('/api/v3/search',{type:'CSR',uf},{
      term,itemsPerPage:limit,currentPage:page,assortment:'mais relevantes',filters:[],searchOffers:false,searchType:'term'
    });
    if (!Array.isArray(data?.items)) throw new Error('Resposta inesperada da busca Panvel.');
    const unique=new Map();
    for(const item of data.items){
      if(item.panvelCode==null) throw new Error('Produto sem panvelCode.');
      if(!unique.has(item.panvelCode)) unique.set(item.panvelCode,item);
    }
    return {retailer:'Panvel',uf,page,matchEvidence:'retailer_search',totalPages:data.totalPages,totalItems:data.totalItems,items:[...unique.values()]};
  }
  async function product(sku,{uf}={}) {
    if(!/^\d+$/.test(sku)) throw new TypeError('panvelCode deve ser numérico.');
    uf=stateCode(uf);
    const item=await request('/api/v2/catalog/'+sku,{uf});
    if(item===null) return null;
    if(String(item?.panvelCode)!==String(sku)) throw new Error('Código divergente na ficha do produto.');
    return {retailer:'Panvel',uf,priceScope:'regional_catalog',branchQuantity:null,...item};
  }
  async function stores({uf,city}) {
    if(!city?.trim()) throw new TypeError('Informe --city.');
    const data=await request('/api/v3/subsidiary',{state:stateCode(uf),city:city.trim().toLocaleUpperCase('pt-BR')});
    if(!Array.isArray(data?.subsidiaries)) throw new Error('Resposta inesperada do diretório.');
    return data.subsidiaries;
  }
  async function cities(){
    const data=await request('/api/v3/subsidiary/state/cities',{});
    if(!Array.isArray(data) || !data.length || !data.every(group=>states.has(group.state) && Array.isArray(group.cities))) throw new Error('Lista de municípios inválida.');
    return data;
  }
  const catalog={search,product,stores,cities};
  return {...catalog,...medicationQueries(catalog)};
}

export {basketCheckpoint,quoteStock,quotePreparedCart,pickupOptions,login,prepareCart} from './pickup.js';
export {nearbyStores,storeDirectory} from './directory.js';
export {resolveOrigin} from './geo.js';
