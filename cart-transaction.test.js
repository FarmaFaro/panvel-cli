import test from 'node:test';
import assert from 'node:assert/strict';
import { transact } from './cart-transaction.js';

function basket(initial) {
  const rows = new Map(
    initial.map(([sku, quantity, later]) => [sku, { sku, quantity, later, seller: 'Panvel' }]),
  );
  const read = async () => ({
    id: 'cart',
    items: [...rows.values()].map((i) => ({ ...i, id: i.sku + '-' + i.quantity + '-' + i.later })),
    totals: { total: [...rows.values()].reduce((sum, i) => sum + (i.later ? 0 : i.quantity * 5), 0) },
  });
  const api = {
    read,
    async select(line, later) {
      rows.get(line.sku).later = later;
      return read();
    },
    async add({ sku }, quantity) {
      rows.set(sku, { sku, quantity, later: false, seller: 'Panvel' });
      return read();
    },
    async quantity(line, qty) {
      assert.equal(
        line.id,
        (await read()).items.find((i) => i.sku === line.sku).id,
        'use current server identifier',
      );
      if (qty === 0) rows.delete(line.sku);
      else rows.get(line.sku).quantity = qty;
      return read();
    },
  };
  let saved = null;
  const store = {
    load: async () => structuredClone(saved),
    save: async (j) => {
      saved = structuredClone(j);
    },
    clear: async () => {
      saved = null;
    },
  };
  const run = (sku, n, quote) => transact(api, sku, n, async () => ({ sku }), quote, store);
  return { api, store, rows, run };
}
const seed = [
  ['11', 1, false],
  ['22', 3, true],
];
for (const sku of ['11', '22', '33']) {
  for (const fail of [false, true]) {
    test(
      'restore active and saved lines for SKU ' + sku + ' on ' + (fail ? 'failure' : 'success'),
      async () => {
        const { api, run, store } = basket(seed),
          before = await api.read();
        const result = run(sku, 2, async () => {
          const active = (await api.read()).items
            .filter((i) => !i.later)
            .map((i) => [i.sku, i.quantity]);
          assert.deepEqual(active, [[sku, 2]]);
          if (fail) throw Error('simulated pickup failure');
          return 5;
        });
        if (fail) await assert.rejects(result, /pickup failure/);
        else assert.equal(await result, 5);
        assert.deepEqual(await api.read(), before);
        assert.equal(await store.load(), null);
      },
    );
  }
}
test('lost response after a committed add is safe to reverse', async () => {
  const { api, run } = basket(seed),
    before = await api.read(),
    add = api.add;
  api.add = async (...args) => {
    await add(...args);
    throw Error('disconnected');
  };
  await assert.rejects(
    run('33', 2, () => assert.fail()),
    /disconnected/,
  );
  assert.deepEqual(await api.read(), before);
});
test('recovers unfinished restoration before another quote', async () => {
  const { api, store, run } = basket(seed),
    before = await api.read(),
    quantity = api.quantity;
  let fail = true;
  api.quantity = (line, n) => {
    if (!n && fail) throw Error('temporarily unavailable');
    return quantity(line, n);
  };
  await assert.rejects(
    run('33', 2, async () => 1),
    /Restauração/,
  );
  assert.equal((await store.load()).actions.length, 1);
  assert.equal((await api.read()).items.find((i) => i.sku === '11').later, false);
  fail = false;
  await run('11', 1, async () => 1);
  assert.deepEqual(await api.read(), before);
  assert.equal(await store.load(), null);
});
test('keeps an external edit and still reactivates other original items', async () => {
  const { api, store, run, rows } = basket(seed);
  await assert.rejects(
    run('33', 2, async () => {
      rows.get('33').quantity = 4;
    }),
    /Restauração/,
  );
  assert.equal(rows.get('33').quantity, 4);
  assert.equal((await api.read()).items.find((i) => i.sku === '11').later, false);
  assert.equal((await store.load()).actions.length, 1);
});
test('capped quantity aborts quote and restores baseline', async () => {
  const { api, run } = basket(seed),
    before = await api.read(),
    add = api.add;
  api.add = (item) => add(item, 1);
  await assert.rejects(
    run('33', 5, () => assert.fail()),
    /quantidade ou seleção/,
  );
  assert.deepEqual(await api.read(), before);
});
test('recovers from lost acknowledgement of a quantity change with a rotated identifier', async () => {
  const { api, run } = basket(seed),
    before = await api.read(),
    set = api.quantity;
  api.quantity = async (line, n) => {
    const cart = await set(line, n);
    if (n === 7) throw Error('disconnected');
    return cart;
  };
  await assert.rejects(
    run('11', 7, () => assert.fail()),
    /disconnected/,
  );
  assert.deepEqual(await api.read(), before);
});

test('an initially empty cart returns to empty', async () => {
  const {api, run} = basket([]);
  const before = await api.read();
  await run('33', 2, async () => assert.equal((await api.read()).items.length, 1));
  assert.deepEqual(await api.read(), before);
});
