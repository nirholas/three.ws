// /api/workspaces itself: list (GET) and create (POST) workspaces. A
// [...route].js catch-all needs at least one segment after its directory, so
// the bare base path is served from here with the same route table. Everything
// below it (/api/workspaces/:id/...) is [...route].js. Route table:
// api/_lib/asset-store/routes.js. Guide: docs/asset-store.md.

import { defineRouter } from '../_lib/agents-v1/http.js';
import { assetStoreRoutes } from '../_lib/asset-store/routes.js';

export default defineRouter({ base: '/api/workspaces', routes: assetStoreRoutes });
