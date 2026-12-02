import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import lockfile from 'proper-lockfile';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function contents(cart) {
  return cart.items
    .map((i) => [i.sku, digest(i.id), i.quantity, i.later, i.seller, i.deliveredBy])
    .sort((a, b) => a[1].localeCompare(b[1]));
}

function signature(cart) {
  const prices = cart.items
    .map((i) => [digest(i.id), i.originalPrice, i.dealPrice, i.total])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const totals = cart.totals ?? {};
  return digest([
    contents(cart),
    prices,
    cart.snapshot,
    totals.subtotal,
    totals.discounts,
    totals.total,
    totals.totalItems,
  ]);
}

function oneLine(cart, sku) {
  const matches = cart.items.filter((line) => line.sku === sku);
  if (matches.length > 1) throw new Error('A seleção por SKU seria ambígua nessa cesta.');
  return matches[0];
}

// Panvel's identifier changes with quantity and returns to its initial value
// when quantity is restored. Check the server's current identifier before undo.
function lineIdentity(line, field) {
  return digest([
    line.sku,
    line.seller,
    line.deliveredBy,
    field === 'quantity' ? line.later : line.quantity,
  ]);
}

async function undo(api, action) {
  const current = await api.read();
  const line = oneLine(current, action.sku);
  if (action.kind === 'add' && !line) return;
  if (!line) throw new Error('Uma linha original desapareceu durante a cotação.');
  const id = digest(line.id);
  if (action.kind === 'add') {
    if ((action.afterId && id !== action.afterId) || line.quantity !== action.to || line.later !== false)
      throw new Error('A linha temporária foi alterada durante a cotação.');
    await api.quantity(line, 0);
    return;
  }
  const field = action.kind === 'select' ? 'later' : 'quantity';
  if (line[field] === action.from && id === action.id) return;
  if (
    line[field] !== action.to ||
    (action.afterId && action.afterId !== id) ||
    action.identity !== lineIdentity(line, field)
  )
    throw new Error('Uma linha foi editada fora da cotação.');
  if (action.kind === 'select') await api.select(line, action.from);
  else await api.quantity(line, action.from);
}

async function restore(api, journal, store) {
  // Undo unrelated SKUs even when a conflicting external edit prevents one
  // reversal. For the same SKU the inverse operations must stay in order.
  const blocked = new Set();
  let failure;
  for (let index = journal.actions.length - 1; index >= 0; index--) {
    const action = journal.actions[index];
    if (blocked.has(action.sku)) continue;
    try {
      await undo(api, action);
      const line = oneLine(await api.read(), action.sku);
      const restored =
        action.kind === 'add'
          ? !line
          : line &&
            digest(line.id) === action.id &&
            (action.kind === 'select' ? line.later : line.quantity) === action.from;
      if (!restored) throw new Error('A Panvel não confirmou a reversão de uma alteração.');
    } catch (error) {
      blocked.add(action.sku);
      failure ??= error;
      continue;
    }
    journal.actions.splice(index, 1);
    await store.save(journal);
  }
  if (failure) throw failure;
  const restored = signature(await api.read()) === journal.before;
  if (!restored)
    throw new Error('A conferência da cesta original divergiu em itens, seleção, vendedor ou valores.');
  await store.clear();
}

export async function recoverCheckpoint(api, store, expected) {
  const cart = await api.read();
  const identity = digest(cart.id);
  if (expected && expected.identity !== identity) throw new Error('A identidade da cesta mudou.');
  const previous = await store.load();
  if (previous) await restore(api, previous, store);
  const fingerprint = signature(previous ? await api.read() : cart);
  if (expected && expected.fingerprint !== fingerprint) throw new Error('A cesta divergiu da conferência registrada.');
  return {identity, fingerprint};
}

// The caller holds the cart lock. Persist intent before sending each request,
// including when a connection might fail after the server commits the write.
export async function transact(api, sku, quantity, offer, quote, store, expectedCart) {
  const previous = await store.load();
  if (previous) {
    await restore(api, previous, store);
  }
  const start = await api.read();
  if (expectedCart && (digest(start.id) !== expectedCart.identity || signature(start) !== expectedCart.fingerprint))
    throw new Error('A cesta foi editada antes da cotação.');
  if (
    start.items.some(
      (i) =>
        typeof i.id !== 'string' ||
        !i.id ||
        typeof i.later !== 'boolean' ||
        !Number.isSafeInteger(i.quantity) ||
        i.quantity < 1,
    )
  )
    throw new Error('Cesta com linhas não identificadas pela Panvel.');
  const selected = oneLine(start, sku);
  const toPark = start.items.filter((i) => i.sku !== sku && !i.later);
  for (const i of toPark) oneLine(start, i.sku);
  const product = selected ? null : await offer();
  const journal = { before: signature(start), actions: [] };
  let expected = digest(contents(start));

  async function apply(action, mutate) {
    const before = await api.read();
    if (digest(contents(before)) !== expected) throw new Error('A cesta foi editada durante a cotação.');
    journal.actions.push(action);
    await store.save(journal);
    const changed = await mutate();
    const line = oneLine(changed, action.sku);
    if (!line) throw new Error('A Panvel não confirmou a alteração solicitada.');
    action.afterId = digest(line.id);
    const actual = action.kind === 'select' ? line.later : line.quantity;
    const wanted = action.to;
    action.to = actual;
    await store.save(journal);
    if (actual !== wanted) throw new Error('A Panvel não confirmou a quantidade ou seleção solicitada.');
    const others = (cart) => contents({ items: cart.items.filter((i) => i.sku !== action.sku) });
    if (digest(others(changed)) !== digest(others(before)))
      throw new Error('Outra linha da cesta mudou durante a cotação.');
    expected = digest(contents(changed));
  }

  async function change(kind, line, to) {
    const field = kind === 'select' ? 'later' : 'quantity';
    const action = {
      kind,
      sku: line.sku,
      id: digest(line.id),
      identity: lineIdentity(line, field),
      from: line[field],
      to,
    };
    await apply(action, () => api[kind](line, to));
  }

  let result, quoteError;
  try {
    for (const line of toPark) await change('select', line, true);
    if (!selected) {
      await apply({ kind: 'add', sku, to: quantity }, () => api.add(product, quantity));
    } else {
      if (selected.later) await change('select', selected, false);
      if (selected.quantity !== quantity)
        await change('quantity', oneLine(await api.read(), sku), quantity);
    }
    if (digest(contents(await api.read())) !== expected)
      throw new Error('A composição mudou antes da cotação.');
    result = await quote();
    if (digest(contents(await api.read())) !== expected)
      throw new Error('A composição mudou durante a cotação.');
  } catch (error) {
    quoteError = error;
  } finally {
    try {
      await restore(api, journal, store);
    } catch (error) {
      throw new Error('Restauração da cesta não confirmada. Confira a cesta. ' + error.message, {
        cause: error,
      });
    }
  }
  if (quoteError)
    throw new Error(quoteError.message + ' Cesta original conferida.', { cause: quoteError });
  return result;
}

export async function lockedCart(cartId, run) {
  const folder = join(homedir(), '.panvel-cli', 'transactions', digest(cartId));
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(folder, { stale: 30000 });
  const path = join(folder, 'restore.json');
  try {
    return await run({
      async load() {
        try {
          return JSON.parse(await readFile(path, 'utf8'));
        } catch (e) {
          if (e.code === 'ENOENT') return null;
          throw e;
        }
      },
      async save(journal) {
        const tmp = join(folder, randomUUID() + '.tmp');
        try {
          await writeFile(tmp, JSON.stringify(journal), { flag: 'wx', mode: 0o600, flush: true });
          await rename(tmp, path);
        } finally {
          await rm(tmp, { force: true });
        }
      },
      clear: () => rm(path, { force: true }),
    });
  } finally {
    await release();
  }
}
