import { defineConfig, type Plugin } from 'vite';
import { handleApiRequest } from './server/windyProxy.mjs';

function windyApiMiddlewarePlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (
      fn: (
        req: import('node:http').IncomingMessage,
        res: import('node:http').ServerResponse,
        next: (err?: unknown) => void,
      ) => void,
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      if (!req.url || !req.url.startsWith('/api/')) {
        next();
        return;
      }
      void handleApiRequest(req, res, process.cwd()).then((handled) => {
        if (!handled) next();
      });
    });
  };

  return {
    name: 'ro3d-windy-api-proxy',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [windyApiMiddlewarePlugin()],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 8080,
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
