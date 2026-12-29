import { loadEnv, type Plugin } from 'vite';
import { DEV_KEY_SETUP, handleApiRequest, type FetchLike, type ServerEnv } from './handler.ts';
import { sendResponse, toWebRequest } from './node.ts';

/** Serves the `/api` routes from the dev server. `vite preview` does not include them. */
export function devApi(): Plugin {
  return {
    name: 'threews-dev-api',
    apply: 'serve',
    configureServer(server) {
      // An empty prefix reads variables without VITE_; they stay in this process.
      const env: ServerEnv = loadEnv(server.config.mode, process.cwd(), '');
      const fetchFn: FetchLike = (input, init) => fetch(input, init);

      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        if (path !== '/api' && !path.startsWith('/api/')) {
          next();
          return;
        }
        void (async () => {
          try {
            const answer = await handleApiRequest(
              toWebRequest(req, res),
              env,
              fetchFn,
              DEV_KEY_SETUP,
            );
            if (answer) await sendResponse(res, answer);
            else next();
          } catch (error: unknown) {
            next(error);
          }
        })();
      });
    },
  };
}
