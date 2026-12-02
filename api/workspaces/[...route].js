// /api/workspaces/*: the team asset store. Route table: api/_lib/asset-store/routes.js.
// Guide: docs/asset-store.md.

import { defineRouter } from '../_lib/agents-v1/http.js';
import { assetStoreRoutes } from '../_lib/asset-store/routes.js';

export default defineRouter({ base: '/api/workspaces', routes: assetStoreRoutes });
