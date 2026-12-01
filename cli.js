#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {openPanvel,stateCode} from './index.js';

const usage = [
  'panvel search <termo> --uf UF [--page N --limit N]',
  'panvel product <panvelCode> ... --uf UF',
  'panvel info <panvelCode> --uf UF',
  'panvel compare <termo> --uf UF [--page N --limit N]',
  'panvel stores --uf UF --city "Cidade"',
  'Opções: --json, --headless, --help'
].join('\n');

async function main([command,...args]) {
  if(command==='--help'||args.includes('--help')) {console.log(usage);return 0;}
  const {values, positionals} = parseArgs({args,allowPositionals:true,options:{
    json:{type:'boolean'},headless:{type:'boolean'},uf:{type:'string'},city:{type:'string'},page:{type:'string'},limit:{type:'string'}
  }});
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
