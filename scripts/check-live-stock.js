// Run manually against a signed-in test basket that already contains another SKU.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { quoteStock, resolveOrigin } from '../index.js';
import { openProfile } from '../pickup.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    quantity: { type: 'string' },
    'radius-km': { type: 'string' },
    cep: { type: 'string' },
    lat: { type: 'string' },
    lon: { type: 'string' },
  },
});
const [sku] = positionals,
  quantity = Number(values.quantity);
if (
  positionals.length !== 1 ||
  !/^[1-9]\d*$/.test(sku) ||
  !Number.isSafeInteger(quantity) ||
  quantity < 1
)
  throw Error('Informe SKU --quantity N e --cep CEP ou --lat=LAT --lon=LON.');
const origin = await resolveOrigin(values);
assert.ok(origin, 'Informe a origem do teste.');

// Read the server-rendered basket in a fresh Chrome process, independently of
// the CLI's API reader and journal. Only the digest and SKU counts leave Chrome.
async function snapshot() {
  const context = await openProfile();
  try {
    const page = await context.newPage();
    await page.goto('https://www.panvel.com/panvel/checkout/cesta', { waitUntil: 'domcontentloaded' });
    return await page.evaluate(async () => {
      const carts = [];
      function visit(value) {
        if (!value || typeof value !== 'object') return;
        if (value.shoppingCartId && value.cartTotals) carts.push(value);
        else Object.values(value).forEach(visit);
      }
      for (const script of document.querySelectorAll('script[type="application/json"]')) {
        try {
          visit(JSON.parse(script.textContent));
        } catch {
          /* Other page metadata. */
        }
      }
      if (carts.length !== 1 || !carts[0].customer) throw Error('Cesta autenticada não confirmada.');
      const cart = carts[0],
        items = cart.items ?? [];
      function stable(value) {
        if (!value || typeof value !== 'object') return value;
        if (Array.isArray(value)) return value.map(stable);
        return Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, stable(value[k])]),
        );
      }
      const lines = items
        .map((i) => [
          i.identifier,
          i.panvelCode,
          i.quantity,
          i.buyLater,
          i.soldBy,
          i.deliveredBy,
          i.originalPrice,
          i.discount,
          i.total,
        ])
        .sort((a, b) => a[0].localeCompare(b[0]));
      const fields = [
        cart.shoppingCartId,
        lines,
        cart.cartTotals,
        cart.coupons,
        cart.payments,
        cart.subsidiary,
        cart.convenance,
      ];
      const bytes = new TextEncoder().encode(JSON.stringify(stable(fields)));
      return {
        digest: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))),
        selected: items.filter((i) => !i.buyLater).map((i) => String(i.panvelCode)),
      };
    });
  } finally {
    await context.close();
  }
}

const before = await snapshot();
assert.ok(
  before.selected.some((id) => id !== sku),
  'Inclua outro SKU selecionado na cesta de teste.',
);
const radiusKm = values['radius-km'] === undefined ? undefined : Number(values['radius-km']);
const filters = { origin, quantity, radiusKm };
const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const result = JSON.parse(execFileSync(process.execPath, [cli, 'stock', ...process.argv.slice(2), '--json'], {
  encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
}));
assert.deepEqual(await snapshot(), before, 'Cesta divergente após sucesso.');
assert.ok(result.cartRestored && result.options.length, 'Escolha um SKU e um município com retirada.');
assert.deepEqual(result.items.map(i => [String(i.panvelCode), i.quantity]), [[sku, quantity]]);
if (radiusKm !== undefined) {
  assert.ok(result.options.every((s,i,a) => Number.isFinite(s.distanceKm) && s.distanceKm <= radiusKm &&
    (i === 0 || s.distanceKm >= a[i-1].distanceKm)), 'Distâncias fora do raio ou fora de ordem.');
  assert.equal(new Set(result.options.map(s => String(s.id))).size,result.options.length);
  console.log('Distâncias das retiradas:', result.options[0].distanceKm.toFixed(2), 'a',
    result.options.at(-1).distanceKm.toFixed(2), 'km.');
  assert.ok(result.municipalities.filter(city => city.status === 'queried').length >= 2,
    'Escolha um raio com pelo menos dois municípios para testar uma falha após a primeira cotação.');
}
console.log('Sucesso conferido:',result.ranking.total,'opções de retirada.',
  result.municipalities ? result.municipalities.filter(c=>c.status==='queried').length+' municípios consultados.' : '');

const launch = chromium.launchPersistentContext;
let delivery,
  pickupCalls = 0, failedAtPickup = false;
try {
  // Only the final pickup response is simulated. Cart mutations, checkout
  // composition, and all recovery calls use the retailer's live API.
  chromium.launchPersistentContext = async function (...args) {
    const context = await launch.apply(this, args);
    context.on('response', (r) => {
      if (new URL(r.url()).pathname === '/api/v3/cart/delivery' && r.ok())
        delivery = r
          .json()
          .then((data) =>
            data.deliveryOptions.flatMap((g) => g.items).map((i) => [String(i.panvelCode), i.quantity]),
          );
    });
    await context.route(
      (url) => url.origin === 'https://www.panvel.com' && url.pathname === '/api/v1/cart/pickup',
      async (route) => {
        pickupCalls++;
        if(radiusKm !== undefined && pickupCalls === 1) return route.continue();
        failedAtPickup = true;
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      },
    );
    return context;
  };
  await assert.rejects(quoteStock(sku, filters), /pickup retornou HTTP 503/);
} finally {
  chromium.launchPersistentContext = launch;
  assert.deepEqual(await snapshot(), before, 'Cesta divergente após a falha.');
}
assert.ok(failedAtPickup);
assert.deepEqual(
  await delivery,
  [[sku, quantity]],
  'A falha deve ocorrer depois de cotar somente a linha temporária.',
);
console.log('Falha 503 simulada após a expedição real. Cesta autenticada idêntica à inicial.');
