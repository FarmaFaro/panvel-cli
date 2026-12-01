import {catalogInfo,retailerComparison} from 'drogasil-cli/retailer-workflows';

export function catalogOffer(item,uf){
  const facts={};
  for(const {key,value} of item.technicalSpecifications??[]){
    if(key && typeof value==='string') (facts[key]??=[]).push(value);
  }
  const price=item.price??item;
  return {sku:String(item.panvelCode),gtin:item.ean==null?null:String(item.ean),name:item.name,brand:item.brandName,
    productUrl:item.link,seller:typeof item.store==='string'?item.store:item.store?.name??null,
    manufacturer:facts.Fabricante?.length===1?facts.Fabricante[0]:null,type:facts.Tipo?.[0]??null,
    currentPrice:price.dealPrice??item.discount?.dealPrice??price.originalPrice??null,
    originalPrice:price.originalPrice??null,conditionalOffer:price.pack??null,
    priceScope:'regional_catalog',uf,facts};
}

export function medicationQueries(catalog){
  function offers(uf){
    const cache=new Map();
    async function product(sku){
      if(!cache.has(sku)){
        const item=await catalog.product(sku,{uf});
        cache.set(sku,item?[catalogOffer(item,uf)]:[]);
      }
      return cache.get(sku);
    }
    async function search(q,page,limit){
      const results=await catalog.search(q,{uf,page,limit});
      if(page>results.totalPages)return [];
      return results.items.map(item=>catalogOffer(item,uf));
    }
    async function hydrate(rows){
      const result=[];
      for(const row of rows)result.push(...await product(row.sku));
      return result;
    }
    async function byGtin(code){
      const results=await catalog.search(code,{uf,limit:8});
      if(results.totalPages>1)throw new Error('Pesquisa por EAN ambígua.');
      const candidates=results.items.map(item=>catalogOffer(item,uf));
      return (await hydrate(candidates)).filter(row=>row.gtin===String(code));
    }
    async function facts(q,page,limit){
      if(/^\d+$/.test(q))return product(q);
      return hydrate((await search(q,page,limit)).slice(0,limit));
    }
    return {product,search,byGtin,facts,factsByGtin:byGtin};
  }
  async function info(queries,{uf,page=1,limit=8,brazil=false}){
    const result=await catalogInfo({queries,retailer:'panvel',page,limit,scope:brazil?'brazil':'catalog'},offers(uf));
    return {...result,uf};
  }
  async function compare(query,{uf,page=1,limit=12,includeGenerics=true}){
    const source=offers(uf);
    if(!/^\d+$/.test(query)){
      const rows=await source.search(query,page,limit);
      const fold=s=>s.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      if(rows.length!==1 || !fold(rows[0].name).includes(fold(query))){
        const candidates=rows.sort((a,b)=>(a.currentPrice??Infinity)-(b.currentPrice??Infinity));
        return {retailerId:'panvel',uf,status:rows.length?'choose_reference':'no_match',candidates,page};
      }
      query=rows[0].sku;
    }
    return {...await retailerComparison({retailer:'panvel',query,includeGenerics},source),uf};
  }
  return {info,compare};
}
