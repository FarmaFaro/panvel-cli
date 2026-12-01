#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {openPanvel,stateCode} from './index.js';

import {login,prepareCart,quotePreparedCart} from './pickup.js';

const usage = [
  'panvel search <termo> --uf UF [--page N --limit N]',
  'panvel product <panvelCode> ... --uf UF',
  'panvel info <panvelCode> --uf UF',
  'panvel compare <termo> --uf UF [--page N --limit N]',
  'panvel stores --uf UF --city "Cidade"',
  'panvel login', 'panvel cart', 'panvel stock <SKU> [--min-qty N] [--store ID]',
  'panvel plan <SKU> ... [--quantity A=N] [--store ID]',
  'Opções: --json, --headless, --help'
].join('\n');

async function main([command,...args]) {
  if(command==='--help'||args.includes('--help')) {console.log(usage);return 0;}
  const {values, positionals} = parseArgs({args,allowPositionals:true,options:{
    json:{type:'boolean'},headless:{type:'boolean'},uf:{type:'string'},city:{type:'string'},page:{type:'string'},limit:{type:'string'},'min-qty':{type:'string'},quantity:{type:'string',multiple:true},store:{type:'string'}
  }});
  if(command==='login'){await login();return 0;}
  if(command==='cart'){await prepareCart();return 0;}
  if(command==='stock'||command==='plan'){
    if(!positionals.length || command==='stock' && positionals.length!==1) throw new TypeError(usage);
    const items=positionals.map(panvelCode=>({panvelCode,quantity:Number(values['min-qty']??1)}));
    for(const line of values.quantity??[]){
      const match=/^([A-Z])=(\d+)$/.exec(line);
      const item=match && items[match[1].charCodeAt(0)-65];
      if(!item) throw new TypeError('Use --quantity A=N, B=N, etc.');
      item.quantity=Number(match[2]);
    }
    const result=await quotePreparedCart(items,{storeId:values.store});
    if(values.json) console.log(JSON.stringify(result));
    else {
      const brl=value=>value===null?'a confirmar':value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
      console.log([result.origin.city,result.origin.state].filter(Boolean).join(' / '));
      for(const row of result.prices.lines){
        console.log(row.quantity+' × '+(row.name??row.panvelCode)+' · SKU '+row.panvelCode+' · '+brl(row.lineTotal));
      }
      console.log('Total informado no checkout: '+brl(result.prices.total));
      if(result.options.length) console.table(result.options.map(o=>({id:o.id,loja:o.name,retirada:o.promise})));
      else console.log('O checkout não ofereceu retirada para esta seleção.');
    }
    return result.options.length?0:3;
  }
  if(!['search','compare','product','info','stores'].includes(command) || (command==='stores'?!values.city:!positionals.length)) throw new TypeError(usage);
  const options={uf:stateCode(values.uf),page:Number(values.page??1),limit:Number(values.limit??24)};
  const client=await openPanvel({headless:values.headless});
  try {
    let result,rows;
    if(command==='stores') result=rows=await client.stores({...options,city:values.city});
    else if(command==='product'||command==='info'){
      rows=[];
      for(const sku of positionals) rows.push(await client.product(sku,options));
      result=rows;
    }else{
      result=await client.search(positionals.join(' '),options);
      rows=result.items;
      if(command==='compare'){
        result.equivalence='unverified';
        rows.sort((a,b)=>(a.price?.dealPrice??a.price?.originalPrice??Infinity)-(b.price?.dealPrice??b.price?.originalPrice??Infinity));
      }
    }
    if(values.json) console.log(JSON.stringify(result));
    else if(command==='stores') console.table(rows.map(s=>({id:s.subsidiaryId,loja:s.friendlyName,rua:s.address?.streetName,numero:s.address?.number,abre:s.openingTime,fecha:s.closeTime})));
    else if(command==='info') console.dir(result,{depth:null});
    else console.table(rows.filter(Boolean).map(p=>({sku:p.panvelCode,nome:p.name,normal:p.originalPrice??p.price?.originalPrice,oferta:p.discount?.dealPrice??p.price?.dealPrice,quantidadePromocional:p.price?.pack?.quantity,precoDoPacote:p.price?.pack?.dealPrice})));
    return rows.length && rows.every(Boolean)?0:3;
  }finally{await client.close();}
}
main(process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(error=>{
  console.error(error.message);process.exitCode=error instanceof TypeError||error.code?.startsWith('ERR_PARSE_ARGS')?1:2;
});
