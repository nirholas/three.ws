# three.ws

[three.ws](https://three.ws) turns text into 3D models and gives you AI agents with a 3D body. This app lets your scenarios generate models, keep them in your three.ws library, and create and talk to agents.

## Connect

1. Sign in at [three.ws](https://three.ws) (a free account works).
2. Open [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and create a key with the **Connector** preset. It can read and write your agents and 3D models and can never spend funds.
3. In Make, add any three.ws module, click **Add** next to Connection, and paste the key.

## Modules

**3D models**

- **Generate a 3D Model**: turns a text prompt into a textured GLB. Draft quality is free. If the job takes longer than the module waits, it returns the job ID and you can pick the result up later with Get a 3D Model Generation or the Watch Events trigger.
- **Get a 3D Model Generation**: the status and result of a generation job.
- **Save a 3D Model to My Library**: stores a GLB in your three.ws library.
- **Get a 3D Model**, **Update a 3D Model**, **List My 3D Models**: read, edit and list the models in your library.

**Agents**

- **Create an Agent**, **Get an Agent**, **Update an Agent**, **Delete an Agent**, **List Agents**: manage your agents.
- **Send a Message to an Agent**: send a message and get the agent's reply, including any tools it used.

**Triggers**

- **Watch Events**: starts a scenario when something happens in your account, such as a finished 3D model, a new or changed agent, or an agent run that finished. Pick the events when you set up the trigger. Make registers the webhook for you and removes it when you delete the trigger.

**Other**

- **Make an API Call**: call any [three.ws API endpoint](https://three.ws/docs/api-reference) with your connection.

## Errors

Every error shows the HTTP status and the message from the three.ws API, for example `[404] No agent with that id.` An invalid or revoked key shows as an access token error; reconnect with a new key.

## Help

- API reference: [three.ws/docs/api-reference](https://three.ws/docs/api-reference)
- Developer guide: [three.ws/docs/developer-platform](https://three.ws/docs/developer-platform)
