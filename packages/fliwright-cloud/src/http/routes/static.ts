import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { CloudError } from '@fliwright/cloud-protocol';

export function registerStaticRoutes(app: FastifyInstance, webRoot: string) {
  app.get('/*', (req, reply) => {
    if (req.url.startsWith('/api/'))
      throw new CloudError(404, 'API route not found');
    const path = req.url.split('?')[0];
    const asset = /^\/assets\/[a-zA-Z0-9_.-]+\.(js|css|svg|webp)$/.test(path);
    const file = asset ? join(webRoot, path) : join(webRoot, 'index.html');
    if (!existsSync(file))
      throw new CloudError(503, 'Web UI has not been built');
    const assetTypes: Record<string, string> = { '.js':'application/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.webp':'image/webp' };
    reply.type(asset ? assetTypes[extname(path)] : 'text/html');
    return readFileSync(file);
  });
}
