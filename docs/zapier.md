# three.ws for Zapier

The three.ws app for [Zapier](https://zapier.com) puts 3D generation and three.ws agents into any Zap. A Zap can turn a form entry, a spreadsheet row or an email into a textured 3D model. It can save that model to your three.ws library, set up an agent, send the agent a message, or give it a goal to work on. Zaps can also start when a model finishes, an agent replies, or an agent's run ends.

## Connect

1. Create an API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) with the **Connector** preset. That preset can read and write your agents and 3D models. It can never move funds from a wallet, but some actions can use account credits.
2. The app is not in the public Zapier directory yet. Add it to your own Zapier account from its code (see [For developers](#for-developers)).
3. In Zapier, pick any three.ws step, click **Sign in**, and paste the key.

Zapier checks the key against `GET /api/v1/me` when you connect. An invalid or revoked key fails right away. The connection is labeled with the start of your account ID, so two three.ws accounts stay apart.

## Triggers

Every trigger checks three.ws on Zapier's polling schedule, so it works on every three.ws plan and uses none of your webhook slots.

- **New 3D Model Generated**: a 3D model generation on your account finished, from Zapier, [Forge](https://three.ws/forge), the API or any other client. Outputs the GLB, a viewer link, the preview image and the prompt.
- **3D Model Generation Failed**: a generation failed. **Include Stalled Generations** is on by default, so it also fires for jobs that stopped making progress; turn it off to get only failed jobs. Outputs the prompt and a suggested retry prompt when there is one.
- **New 3D Model in Library**: a model was saved to your library. Optionally only private, unlisted or public ones.
- **New Agent**: an agent was created on your account.
- **New Agent Message**: a new message in your conversation with one agent. By default only the agent's replies; pick **Both** to include messages sent to it.
- **Agent Run Finished**: one of an agent's runs completed, failed, was cancelled or ran out of budget. Optionally only one of those outcomes. Outputs the result or the error, the step count and the cost.

## Actions

- **Generate 3D Model** (`POST /api/forge`): sends a text prompt to Forge. A cached or quick draft comes back within the step with the GLB, a viewer link and a preview image. Zapier stops a step after 30 seconds, so a model that takes longer returns its job ID with status `queued` or `running`. Pick it up with **Find 3D Model Generation**, or start the next Zap on **New 3D Model Generated**. Draft quality is free; Standard and High take longer and may need account credits.
- **Save 3D Model to Library** (`POST /api/avatars/from-forge`): stores a GLB as a model in your library, with a name, visibility (private, unlisted or public), tags and the prompt. Returns the model's ID and page.
- **Update 3D Model** (`PATCH /api/avatars/:id`): renames a model or changes its description, visibility or tags.
- **Create Agent**, **Update Agent**, **Delete Agent**: work with your agents through the [v1 agents API](api-reference.md). Dropdowns list your agents, the chat models that can use tools, and the strategy presets. Fields you leave empty in Update Agent keep their value.
- **Send Message to Agent** (`POST /api/v1/agents/:id/messages`): sends a message and returns the agent's reply, the model that answered, and the cost in credits.
- **Start Agent Run** (`POST /api/v1/agents/:id/runs`): gives an agent a goal to work on by itself with its tools, with an optional step limit and credit budget. A zero budget keeps the run on free models. With **Wait for Result** on (the default), the step watches the run for up to 20 seconds, so a short goal returns its result right there. A longer run returns its current status: pair it with **Agent Run Finished** to act on the outcome.

## Searches

- **Find 3D Model Generation**: by job ID. Returns the status, and the GLB once the job is done.
- **Find 3D Model in Library**: by exact name, slug or ID.
- **Find Agent**: by exact name (any letter case) or ID. **Find or Create Agent** creates the agent when the search finds none.

A search that finds nothing returns no result instead of failing, so Zapier's "if nothing is found" options work.

## Errors

Every error shows the API's own message and the HTTP status, for example `No agent with that id. (HTTP 404)`.

- 401 marks the connection as expired. Reconnect with a new key.
- 429 tells Zapier to retry after the wait the server asked for.
- 403 means the key's preset does not allow that call. Create a key with the Connector preset.

## For developers

The app is code in [integrations/zapier/](../integrations/zapier/README.md), built with the Zapier Platform CLI. Its README covers building and testing it. To use it in your own Zaps, register and push it to your Zapier account with that CLI (`zapier-platform register`, then `zapier-platform push`).
