import path from 'path';
import fs from 'fs';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { PORT, ensureDataDirectories } from './server/config.ts';
import { createApiRouter } from './server/api/routes.ts';

async function bootstrapServer() {
  ensureDataDirectories();
  const app = express();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));

  app.use('/api', createApiRouter());

  const isProduction = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (isProduction && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`INFINITY AI server listening on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  console.warn('Handled background async rejection:', msg.slice(0, 200));
});

bootstrapServer().catch((err) => {
  console.error('Failed to start INFINITY AI server:', err);
  process.exit(1);
});
