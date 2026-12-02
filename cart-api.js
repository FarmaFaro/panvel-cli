const site = 'https://www.panvel.com';
const cartPath = '/api/v1/cart';

// Only the storefront's current session makes requests. No credentials are
// extracted from Chrome or passed to Node.
async function openStorePage(page, path) {
  const response = await page.goto(site + path, { waitUntil: 'domcontentloaded' });
  if (new URL(page.url()).origin !== site) throw new Error('Origem inesperada no checkout.');
  if (!response?.ok()) throw new Error('A Panvel não abriu ' + path + ' (HTTP ' + (response?.status() ?? 'desconhecido') + ').');
}

async function authenticatedCartId(page) {
  await openStorePage(page, '/panvel/checkout/cesta');
  return page.evaluate(() => {
    const ids = new Set();
    function visit(value) {
      if (!value || typeof value !== 'object') return;
      if (value.shoppingCartId && value.cartTotals) {
        if (value.customer) ids.add(value.shoppingCartId);
        return;
      }
      Object.values(value).forEach(visit);
    }
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      try {
        visit(JSON.parse(script.textContent));
      } catch {
        /* Other page metadata. */
      }
    }
    return ids.size === 1 ? [...ids][0] : null;
  });
}

export async function cartClient(page) {
  let bootstrap = await authenticatedCartId(page);
  if (!bootstrap) {
    // A fresh Chrome process may reach SSR before the storefront refreshes the account session.
    await openStorePage(page, '/panvel/');
    const signedIn = await page
      .getByRole('button', { name: /olá/i })
      .waitFor({ timeout: 8000 })
      .then(
        () => true,
        (e) => {
          if (e.name === 'TimeoutError') return false;
          throw e;
        },
      );
    if (signedIn) bootstrap = await authenticatedCartId(page);
  }
  if (!bootstrap) throw new Error('Abra uma sessão autenticada com panvel login.');

  async function request(path, method = 'GET', body) {
    const result = await page.evaluate(
      async ({ path, method, body }) => {
        const response = await fetch(path, {
          method,
          credentials: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          headers: body
            ? { 'content-type': 'application/json', accept: 'application/json' }
            : { accept: 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) return { status: response.status };
        const data = await response.json();
        if (data?.shoppingCartId && data.cartTotals) {
          function sorted(value) {
            if (!value || typeof value !== 'object') return value;
            if (Array.isArray(value)) return value.map(sorted);
            return Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((k) => [k, sorted(value[k])]),
            );
          }
          // Compare checkout settings without exporting customer, coupon or payment data.
          const settings = [
            data.cartTotals,
            data.coupons,
            data.payments,
            data.subsidiary,
            data.convenance,
            (data.items ?? [])
              .map((i) => [i.identifier, i.discount])
              .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
          ];
          const bytes = new TextEncoder().encode(JSON.stringify(sorted(settings)));
          const snapshot = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join(
            '.',
          );
          return {
            status: response.status,
            data: {
              id: data.shoppingCartId,
              authenticated: !!data.customer,
              items: (data.items ?? []).map((i) => ({
                sku: String(i.panvelCode),
                id: i.identifier,
                quantity: i.quantity,
                later: i.buyLater,
                seller: i.soldBy,
                deliveredBy: i.deliveredBy,
                total: i.total,
                originalPrice: i.originalPrice,
                dealPrice: i.discount?.dealPrice ?? null,
              })),
              totals: data.cartTotals,
              snapshot,
            },
          };
        }
        return { status: response.status, data };
      },
      { path, method, body },
    );
    if (result.status !== 200)
      throw new Error(
        'Panvel ' + method + ' ' + path.split('?')[0] + ' retornou HTTP ' + result.status + '.',
      );
    return result.data;
  }

  function check(cart) {
    if (!cart?.authenticated || cart.id !== bootstrap || !Array.isArray(cart.items))
      throw new Error('A sessão ou a identidade da cesta mudou.');
    return cart;
  }
  return {
    read: async () => check(await request(cartPath + '?auth=true&key=' + Date.now())),
    async offer(sku, uf) {
      const p = await request('/api/v2/catalog/' + sku + '?uf=' + encodeURIComponent(uf));
      if (
        String(p?.panvelCode) !== sku ||
        !Number.isSafeInteger(Number(p.ean)) ||
        Number(p.ean) <= 0 ||
        !Number.isFinite(p.originalPrice) ||
        p.originalPrice < 0
      )
        throw new Error('SKU sem oferta confirmada na Panvel.');
      if (p.seller)
        throw new Error('Cotação automática de retirada disponível para produtos vendidos pela Panvel.');
      return { panvelCode: Number(sku), ean: Number(p.ean), price: p.originalPrice };
    },
    add: async (offer, quantity) =>
      check(await request(cartPath + '/item', 'POST', { items: [{ ...offer, quantity }] })),
    quantity: async (line, quantity) =>
      check(
        await request(cartPath + '/item', 'PATCH', {
          panvelCode: Number(line.sku),
          identifier: line.id,
          quantity,
        }),
      ),
    select: async (line, later) =>
      check(
        await request(cartPath + '/item/purchase-selection', 'PATCH', {
          mode: later ? 'BUY_LATER' : 'BUY_NOW',
          items: [{ panvelCode: Number(line.sku) }],
        }),
      ),
    delivery: () => request('/api/v3/cart/delivery?key=' + Date.now()),
    async cities() {
      const data = await request(cartPath + '/pickup/address');
      if (!Array.isArray(data?.states))
        throw new Error('O checkout não retornou a lista de municípios de retirada.');
      return data.states;
    },
    async pickup(state, city) {
      const params = new URLSearchParams({ state, city, key: String(Date.now()) });
      const data = await request(cartPath + '/pickup?' + params);
      if (!Array.isArray(data?.stores)) throw new Error('Resposta de retirada inválida.');
      return data.stores;
    },
  };
}
