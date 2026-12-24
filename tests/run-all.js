#!/usr/bin/env node
/**
 * Test runner: one shared `npx serve` server + one shared browser,
 * a fresh page per test file.
 *
 * Each tests/*.test.js file exports `async function run(page)`.
 *
 * Usage: node tests/run-all.js [filter]
 *   filter: optional substring; only run test files whose name contains it.
 *
 * Exits 0 if all tests pass, 1 if any fail.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execSync } = require('child_process');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const filter = process.argv[2] || '';
const PORT = 3000;
const SERVER_URL = `http://127.0.0.1:${PORT}`;

const files = fs
  .readdirSync(__dirname)
  .filter((f) => f.endsWith('.test.js'))
  .filter((f) => f.includes(filter))
  .sort();

if (files.length === 0) {
  console.error(`No test files found${filter ? ` matching "${filter}"` : ''}.`);
  process.exit(1);
}

/** Return true only when a listener accepts a connection on the test port. */
function portIsOccupied(port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (occupied) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(occupied);
    };
    socket.setTimeout(1000, () => finish(true));
    socket.once('connect', () => finish(true));
    socket.once('error', (error) => {
      if (settled) return;
      if (error.code === 'ECONNREFUSED') {
        finish(false);
      } else {
        settled = true;
        socket.destroy();
        reject(new Error(`Could not check port ${port}: ${error.message}`));
      }
    });
  });
}

/** Never silently attach the suite to a server owned by another process. */
async function assertPortFree(port) {
  if (await portIsOccupied(port)) {
    throw new Error(
      `Port ${port} is already occupied; refusing to run tests against a foreign server. ` +
      'Stop the listener and retry.'
    );
  }
}

/** Poll for a successful HTTP response from the intended server. */
async function waitForServer(url, timeoutMs = 30000, server = null) {
  const start = Date.now();
  while (Date.now() - start <= timeoutMs) {
    if (server && (server.exitCode !== null || server.signalCode !== null)) {
      throw new Error(`Server exited before becoming ready at ${url}`);
    }

    const status = await new Promise((resolve) => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      });
      req.on('error', () => resolve(null));
      req.setTimeout(1000, () => {
        req.destroy();
        resolve(null);
      });
    });
    if (status === 200) return;
    if (server && (server.exitCode !== null || server.signalCode !== null)) {
      throw new Error(`Server exited before becoming ready at ${url}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not become ready at ${url}; expected a successful HTTP response`);
}

/** Kill only the server process tree created by this runner. */
function killServer(server) {
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(server.pid, 'SIGTERM');
    }
  } catch {
    // already dead
  }
}

(async () => {
  let server;
  let browser;
  let serverOutput = '';
  try {
    await assertPortFree(PORT);
    server = spawn('npx', ['serve', '.', '-l', String(PORT), '--no-port-switching'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });
    server.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
    server.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });
    server.on('error', (error) => { serverOutput += `\n${error.message}`; });

    await waitForServer(SERVER_URL, 30000, server);
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`Server exited during startup at ${SERVER_URL}`);
    }
    browser = await chromium.launch();

    console.log(`\nRunning ${files.length} test file(s) (shared server + browser)...\n`);

    const results = [];
    for (const file of files) {
      process.stdout.write(`\n=== ${file} ===\n`);
      const { run } = require(path.join(__dirname, file));
      const page = await browser.newPage();
      let ok = true;
      try {
        await run(page);
      } catch (e) {
        ok = false;
        console.error(`FAIL: ${e.message}`);
      } finally {
        await page.close();
      }
      results.push({ file, ok });
    }

    console.log('\n' + '='.repeat(50));
    console.log('SUMMARY');
    console.log('='.repeat(50));
    for (const r of results) {
      console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.file}`);
    }
    console.log('='.repeat(50));
    const passed = results.filter((r) => r.ok).length;
    console.log(`${passed}/${results.length} passed`);
    process.exitCode = passed === results.length ? 0 : 1;
  } catch (e) {
    console.error('Runner error:', e.message);
    if (serverOutput.trim()) console.error(serverOutput.trim());
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (server) killServer(server);
  }
})();
