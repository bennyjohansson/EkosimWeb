const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const dns = require('node:dns');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const axios = require('axios');

const listen = (server) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

test('Axios redirects do not forward authorization across hostnames and HTTP errors reject', async (t) => {
  dns.setDefaultResultOrder('ipv4first');
  let receivedAuthorization;
  const destination = http.createServer((req, res) => {
    receivedAuthorization = req.headers.authorization;
    res.writeHead(req.url === '/missing' ? 404 : 200).end('fixture');
  });
  const destinationPort = await listen(destination);
  const redirector = http.createServer((req, res) => {
    res.writeHead(302, { Location: `http://localhost:${destinationPort}/ok` }).end();
  });
  const redirectPort = await listen(redirector);
  t.after(async () => {
    await Promise.all([
      new Promise((resolve) => redirector.close(resolve)),
      new Promise((resolve) => destination.close(resolve)),
    ]);
  });

  const response = await axios.get(`http://127.0.0.1:${redirectPort}/`, {
    headers: { Authorization: 'Bearer fixture-only' },
    maxRedirects: 1,
    proxy: false,
  });
  assert.equal(response.status, 200);
  assert.equal(receivedAuthorization, undefined);

  await assert.rejects(
    axios.get(`http://127.0.0.1:${destinationPort}/missing`, { proxy: false }),
    (error) => error.response?.status === 404,
  );
});

test('concurrently starts command pairs and stops peers after a failure', { skip: process.platform === 'win32' }, () => {
  const concurrentlyBin = path.resolve(__dirname, '../node_modules/.bin/concurrently');
  const first = `node -e 'process.stdout.write("api-ok")'`;
  const second = `node -e 'process.stdout.write("frontend-ok")'`;
  const success = spawnSync(concurrentlyBin, [first, second], { encoding: 'utf8', timeout: 5000 });
  assert.equal(success.status, 0, success.stderr || success.stdout);
  assert.match(success.stdout, /api-ok/);
  assert.match(success.stdout, /frontend-ok/);

  const slow = `node -e 'setTimeout(() => {}, 30000)'`;
  const fail = `node -e 'process.exit(1)'`;
  const failure = spawnSync(concurrentlyBin, ['--kill-others-on-fail', slow, fail], {
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(failure.status, 1, failure.stderr || failure.stdout);
  assert.match(failure.stdout, /Sending SIGTERM to other processes/);
});
