import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {saveDirectory} from './scripts/refresh-stores.js';

test('only changes to directory data replace the published file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'panvel-directory-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const target = pathToFileURL(join(dir, 'stores.json'));
  const record = {subsidiaryId:4, friendlyName:'Borges', address:{latitude:-30, longitude:-51}};
  const directory = {
    source:'Panvel', total:1, withCoordinates:1,
    municipalities:[{state:'RS', city:'PORTO ALEGRE', count:1}], stores:[record]
  };
  assert.equal(await saveDirectory(target, directory), true);
  const published = await readFile(target, 'utf8');
  assert.equal(await saveDirectory(target, structuredClone(directory)), false);
  assert.equal(await readFile(target, 'utf8'), published);

  const moved = {...record, address:{...record.address, latitude:-30.03}};
  assert.equal(await saveDirectory(target, {...directory, stores:[moved]}), true);
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')).stores, [moved]);
});
