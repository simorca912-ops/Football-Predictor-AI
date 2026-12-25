import { spawn } from 'node:child_process';

const port = 4317;
const baseUrl = `http://127.0.0.1:${port}`;
const child = spawn('npx', ['tsx', 'server.ts'], {
  env: { ...process.env, PORT: String(port), NODE_ENV: 'development' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32',
});

let serverOutput = '';
child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  let response = null;
  let lastConnectionError = null;
  const deadline = Date.now() + 240_000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Application server exited early (code=${child.exitCode}).\\n${serverOutput.slice(-12000)}`);
    }
    try {
      response = await fetch(`${baseUrl}/api/daily/initialize`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(210_000),
      });
      break;
    } catch (error) {
      lastConnectionError = error;
      await sleep(1500);
    }
  }

  if (!response) {
    throw new Error(`Application HTTP probe timed out: ${String(lastConnectionError)}\\n${serverOutput.slice(-12000)}`);
  }

  const raw = await response.text();
  let payload = null;
  try { payload = JSON.parse(raw); } catch {}

  console.log('APP_HTTP_INITIALIZE_RESULT ' + JSON.stringify({
    requestUrl: `${baseUrl}/api/daily/initialize`,
    httpStatus: response.status,
    ok: response.ok,
    responseDate: payload?.date ?? null,
    totalMatchesFound: payload?.totalMatchesFound ?? null,
    selectedMatches: Array.isArray(payload?.selectedMatches) ? payload.selectedMatches.length : null,
    error: payload?.error ?? null,
    responsePreview: response.ok ? undefined : raw.slice(0, 5000),
  }));

  if (!response.ok) {
    console.log('APP_SERVER_LOG_TAIL ' + serverOutput.slice(-12000));
    process.exitCode = 1;
  } else if (!payload || typeof payload !== 'object' || !payload.date) {
    console.log('APP_SERVER_LOG_TAIL ' + serverOutput.slice(-12000));
    throw new Error('The application endpoint returned JSON without a daily report date.');
  }
} finally {
  const signalProcessTree = (signal: NodeJS.Signals) => {
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  };

  signalProcessTree('SIGTERM');
  await sleep(1500);
  if (child.exitCode === null) signalProcessTree('SIGKILL');
}
