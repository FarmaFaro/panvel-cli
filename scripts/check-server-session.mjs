// Exercises the Linux runtime and a reopened profile without contacting the retailer.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {cartClient} from '../cart-api.js';

const profile = await mkdtemp(join(tmpdir(), 'panvel-ci-profile-'));
const launch = () => chromium.launchPersistentContext(profile, {channel:'chrome', headless:false});
const site = 'https://www.panvel.com';
const fixture = {shoppingCartId:'test-cart', customer:{test:true}, cartTotals:{total:0}, items:[]};
let context;
try {
  context = await launch();
  await context.addCookies([{name:'ci-session',value:'fixture',url:site,expires:Math.floor(Date.now()/1000)+600}]);
  await context.close();
  context = await launch();
  let denied=false, storefrontOpened=false, cartExpired=false;
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if(url.origin !== site) return route.abort();
    if(denied) return route.fulfill({status:403,body:'Forbidden'});
    if(!(await route.request().headerValue('cookie'))?.includes('ci-session=fixture'))
      return route.fulfill({status:401,body:'Missing test session'});
    if(url.pathname === '/') {
      storefrontOpened=true;
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<button>Olá</button>'});
    }
    if(url.pathname === '/panvel/checkout/cesta') {
      const embedded=storefrontOpened ? fixture : {...fixture,customer:null};
      return route.fulfill({contentType:'text/html',body:'<script type="application/json">'+JSON.stringify(embedded)+'</script>'});
    }
    if(url.pathname === '/api/v1/cart') {
      if(cartExpired) return route.fulfill({status:401,body:'Expired test session'});
      return route.fulfill({json:fixture});
    }
    return route.abort();
  });
  const page = await context.newPage();
  const cart = await (await cartClient(page)).read();
  assert.equal(storefrontOpened,true);
  assert.equal(cart.authenticated,true);
  assert.equal(cart.id,fixture.shoppingCartId);
  assert.deepEqual(cart.items,[]);
  cartExpired=true;
  await assert.rejects(async () => (await cartClient(page)).read(),/HTTP 401/);
  denied=true;
  await assert.rejects(cartClient(page),/HTTP 403/);
  console.log('Perfil reaberto, cesta de teste confirmada e falhas HTTP 401 e 403 verificadas.');
} finally {
  await context?.close();
  await rm(profile,{recursive:true,force:true});
}
