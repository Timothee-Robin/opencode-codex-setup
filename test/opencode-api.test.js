'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { fetchCodexCatalog, fetchCodexModels, OpencodeApiError } = require('../src/opencode-api');

function withServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/models` });
    });
  });
}

test('fetchCodexModels returns parsed models on success', async () => {
  const { server, url } = await withServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer oc_sk_test');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ models: [{ slug: 'opencode-go/gpt-6-luna', display_name: 'GPT-6 Luna' }, { slug: 'opencode-go/kimi-k3' }, { bad: true }] }));
  });
  try {
    const models = await fetchCodexModels('oc_sk_test', { catalogUrl: url });
    assert.equal(models.length, 2);
    assert.equal(models[0].slug, 'opencode-go/gpt-6-luna');
  } finally {
    server.close();
  }
});

test('fetchCodexCatalog keeps the raw catalog response for the local snapshot', async () => {
  const payload = { models: [{ slug: 'opencode-go/gpt-6-luna', display_name: 'GPT-6 Luna', extra: 1 }] };
  const { server, url } = await withServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  });
  try {
    const catalog = await fetchCodexCatalog('oc_sk_test', { catalogUrl: url });
    assert.equal(catalog.models.length, 1);
    assert.deepEqual(catalog.raw, payload);
  } finally {
    server.close();
  }
});

test('fetchCodexModels maps 401 to INVALID_KEY', async () => {
  const { server, url } = await withServer((req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'unauthorized' }));
  });
  try {
    await assert.rejects(
      () => fetchCodexModels('bad', { catalogUrl: url }),
      (err) => err instanceof OpencodeApiError && err.code === 'INVALID_KEY'
    );
  } finally {
    server.close();
  }
});

test('fetchCodexModels throws NO_MODELS when the list is empty', async () => {
  const { server, url } = await withServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ models: [] }));
  });
  try {
    await assert.rejects(
      () => fetchCodexModels('oc_sk_test', { catalogUrl: url }),
      (err) => err instanceof OpencodeApiError && err.code === 'NO_MODELS'
    );
  } finally {
    server.close();
  }
});
