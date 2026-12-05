import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { SentinelEngine } from './src/server/engine.js';
import { runEvaluationSuite } from './src/server/evals.js';
import { FailureType, ServiceName } from './src/shared/types.js';
import { SERVICE_NAMES } from './src/server/sandbox.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json());

  const engine = new SentinelEngine();
  engine.start(2000);

  let latestEvalReport = await runEvaluationSuite();

  // Health & Sandbox Microservice inspection endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'project-sentinel', timestamp: Date.now() });
  });

  app.get('/api/snapshot', (_req, res) => {
    res.json(engine.getSnapshot());
  });

  // Expose live demo-service /health and /metrics endpoints directly over HTTP
  app.get('/api/demo-services/:service/health', (req, res) => {
    const svc = req.params.service as ServiceName;
    if (!SERVICE_NAMES.includes(svc)) {
      res.status(404).json({ error: 'Unknown service' });
      return;
    }
    const rt = engine.sandbox.runtime[svc];
    const latest = engine.metrics[svc]?.slice(-1)[0];
    const healthy = latest ? latest.availability === 1 : true;
    res.status(healthy ? 200 : 503).json({
      service: svc,
      status: rt.status,
      tag: rt.currentTag,
      replicas: rt.replicas,
      uptime_seconds: rt.uptimeSeconds,
    });
  });

  app.get('/api/demo-services/:service/metrics', (req, res) => {
    const svc = req.params.service as ServiceName;
    if (!SERVICE_NAMES.includes(svc)) {
      res.status(404).json({ error: 'Unknown service' });
      return;
    }
    res.json({
      service: svc,
      latest: engine.metrics[svc]?.slice(-1)[0] || null,
      history: engine.metrics[svc]?.slice(-30) || [],
    });
  });

  app.post('/api/chaos/inject', (req, res) => {
    const { service, failure, persistent } = req.body as {
      service?: ServiceName;
      failure?: FailureType;
      persistent?: boolean;
    };
    if (!service || !SERVICE_NAMES.includes(service) || !failure) {
      res.status(400).json({ error: 'Valid service and failure type required.' });
      return;
    }
    engine.injectFailure(service, failure, { persistent });
    res.json({ ok: true, message: `Injected ${failure} into ${service}` });
  });

  app.post('/api/chaos/scenario', (req, res) => {
    const { scenario } = req.body as { scenario?: 'A' | 'B' | 'C' | 'D' };
    if (!scenario || !['A', 'B', 'C', 'D'].includes(scenario)) {
      res.status(400).json({ error: 'Scenario must be A, B, C, or D' });
      return;
    }
    const result = engine.triggerScenario(scenario);
    res.json({ ok: true, ...result });
  });

  app.post('/api/chaos/reset', (_req, res) => {
    engine.resetSandbox();
    res.json({ ok: true, message: 'Sandbox reset to healthy baseline' });
  });

  app.post('/api/incidents/:id/approve', async (req, res) => {
    const operator = (req.body?.operator as string) || 'oncall-sre';
    const inc = await engine.approveIncident(req.params.id, operator);
    if (!inc) {
      res.status(404).json({ error: 'Incident not found or missing remediation plan' });
      return;
    }
    res.json({ ok: true, incident: inc });
  });

  app.post('/api/incidents/:id/reject', (req, res) => {
    const operator = (req.body?.operator as string) || 'oncall-sre';
    const reason = (req.body?.reason as string) || 'Operator rejected automated recommendation';
    const inc = engine.rejectIncident(req.params.id, operator, reason);
    if (!inc) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    res.json({ ok: true, incident: inc });
  });

  app.post('/api/safety', (req, res) => {
    const updated = engine.updateSafety(req.body || {});
    res.json({ ok: true, safety: updated });
  });

  app.get('/api/evals', (_req, res) => {
    res.json(latestEvalReport);
  });

  app.post('/api/evals/run', async (_req, res) => {
    latestEvalReport = await runEvaluationSuite();
    res.json(latestEvalReport);
  });

  // Server-Sent Events (SSE) endpoint for reliable real-time dashboard streaming behind proxies
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = (snap: ReturnType<typeof engine.getSnapshot>) => {
      res.write(`data: ${JSON.stringify({ type: 'snapshot', payload: snap })}\n\n`);
    };

    sendSnapshot(engine.getSnapshot());
    const unsubscribe = engine.subscribe(sendSnapshot);

    const heartbeat = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  const server = http.createServer(app);

  // WebSocket server on /ws for external WS clients using noServer upgrade handling
  const wss = new WebSocketServer({ noServer: true });
  wss.on('connection', (ws: WebSocket) => {
    ws.send(JSON.stringify({ type: 'snapshot', payload: engine.getSnapshot() }));
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`).pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  engine.subscribe((snapshot) => {
    const msg = JSON.stringify({ type: 'snapshot', payload: snapshot });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server } : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const portArgIdx = process.argv.indexOf('--port');
  const cliPort = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) : NaN;
  const PORT = Number.isFinite(cliPort) ? cliPort : Number(process.env.PORT || 3000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Project Sentinel server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Project Sentinel:', err);
  process.exit(1);
});
