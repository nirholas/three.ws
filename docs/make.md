# three.ws for Make

The three.ws app for [Make](https://www.make.com) puts 3D generation and three.ws agents into any Make scenario. A scenario can turn a form entry, a spreadsheet row or a chat message into a textured 3D model. It can save that model to your three.ws library, set up an agent, and send the agent a message. It can also start whenever something happens in your three.ws account.

## Connect

1. Create an API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) with the **Connector** preset. That preset can read and write your agents and 3D models. It can never spend funds.
2. In Make, add any three.ws module, click **Add** next to Connection, and paste the key.

Make checks the key against `GET /api/v1/me` when you save the connection. An invalid or revoked key fails right away.

## Modules

**3D models**

- **Generate a 3D Model** (`POST /api/forge`): sends a text prompt to Forge. It waits up to about 25 seconds and returns the GLB, a viewer link and a preview image. If the model is not ready by then, it returns the job ID with status `queued` or `running`. Pick the result up with **Get a 3D Model Generation**, or with the **Watch Events** trigger on `forge.completed`. Draft quality is free; Standard and High take longer and may need account credits.
- **Get a 3D Model Generation** (`GET /api/forge?job=`): returns a job's status and result.
- **Save a 3D Model to My Library** (`POST /api/avatars/from-forge`): stores a GLB as a model in your library, with a name, visibility (private, unlisted or public) and up to 20 tags.
- **Get a 3D Model**, **Update a 3D Model**, **List My 3D Models**: read, edit and list your library (`/api/avatars`).

**Agents**

- **Create an Agent**, **Get an Agent**, **Update an Agent**, **Delete an Agent**, **List Agents**: work with your agents through the [v1 agents API](api-reference.md). Drop-downs list your agents, the chat models that can use tools, and the strategy presets.
- **Send a Message to an Agent** (`POST /api/v1/agents/:id/messages`): sends a message and returns the agent's reply. The reply includes the model that answered, the cost in credits, and each tool the agent called.

**Triggers**

- **Watch Events**: an instant trigger. When you turn the scenario on, Make registers a webhook at `POST /api/v1/webhooks` for the events you picked, optionally narrowed to one agent. Make removes the webhook when the trigger is deleted. Every event type in [`GET /api/v1/webhooks/events`](developer-platform.md#webhooks) can be picked, including `forge.completed`, `agent.created`, `agent.updated`, `agent.deleted`, `message.received` and `run.finished`. The trigger outputs the delivered event: `id`, `type`, `created_at` and `data`.

**Other**

- **Make an API Call**: calls any three.ws endpoint with your connection. Enter a path such as `/api/v1/agents`. The URL is always treated as a path on `https://three.ws`, so the key is never sent to another host, even if a full URL is pasted.

## Errors

Every error shows the HTTP status and the API's own message, for example `[404] No agent with that id.` Make sorts errors by type, so a scenario's error handlers can react to each one:

- 400, 404, 409 and 422 are DataError.
- 401 is InvalidAccessTokenError. Reconnect with a new key.
- 403 is InvalidConfigurationError. The key's preset does not allow that call.
- 429 is RateLimitError.
- 5xx is ConnectionError.

The key is sanitized out of every scenario log.

## For developers

The app is defined in code in [integrations/make/](../integrations/make/README.md). Tests replay a recorded production run of every module, and an opt-in live test runs the same scenario against production. `node scripts/make-app.mjs push` publishes the definition to a Make account through the Custom Apps API.
