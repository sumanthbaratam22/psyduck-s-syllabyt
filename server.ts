import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import app from './api/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

async function startLocalServer() {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SyllabiStream local server listening on http://localhost:${PORT}`);
  });
}

// Guard app.listen so serverless/production environments never bind a port
if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
  startLocalServer().catch((err) => {
    console.error('Failed to start local server:', err);
    process.exit(1);
  });
} else if (!process.env.VERCEL) {
  // Non-Vercel static serving helper if ever imported outside local dev
  const distPath = path.resolve(__dirname, 'dist');
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
}

export default app;
