import type { FastifyInstance } from 'fastify';
import { registerDeviceEvents } from '../../device-events.js';
import type { RouteContext } from '../context.js';
import { param } from '../request.js';

export function registerDeviceRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store } = ctx;

  registerDeviceEvents(app, store, (req) => {
    ctx.browser(req);
  });

  app.get('/api/devices', (req) => {
    ctx.browser(req);
    return store.listDevices();
  });
  app.get('/api/devices/:id', (req) => {
    ctx.browser(req);
    return store.getDevice(param(req, 'id'));
  });
  app.put('/api/devices/:id', (req) => {
    const who = ctx.operator(req);
    return store.updateDevice(param(req, 'id'), req.body, who.name);
  });
}
