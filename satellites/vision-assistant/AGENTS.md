# Working with this repository

## Help a first-time user run the app

When asked to set up, run, try or preview this project, assume the user is not a web developer.
Use plain English by default and keep explanations brief. Read README.md, package.json and
.env.example before acting. Follow these instructions even when the user's prompt is short.

1. Work in this repository. If it has not been downloaded, clone the repository URL supplied by
   the user into a new folder. Never overwrite an existing checkout or local configuration.
2. Default to running locally in the user's desktop browser. Deploy only when explicitly asked.
   Check the required runtime and the pinned package manager from package.json. Install project
   dependencies with the lockfile. If a required system tool is missing, explain the minimum
   action needed and link its official installer; do not silently change system-wide settings.
3. Check whether THREE_WS_API_KEY is configured without printing its
   value. Create .env.local from .env.example only when it does not already exist.
4. If credentials are missing, guide the user through the following handoff:
   - Say: "You'll need a three.ws API key. Do you already have one, or would
     you like help finding it?"
   - Link https://three.ws/dashboard/api, where a signed-in user creates a key under
     "API & Embed", and https://three.ws/create-agent for an account with no agents yet (until
     then the app offers the public agent directory). Dashboard layouts can change: describe
     what the page shows rather than inventing exact button names.
   - Open .env.local in the available editor, or tell the user how to open it. Point to
     THREE_WS_API_KEY. Ask them to enter the value there and save. The app loads the account's
     agents automatically; do not ask the user for agent IDs.
     Do not ask them to paste the API key into chat. Wait for confirmation before connecting.
5. Start pnpm dev, keep the server running, and open the actual printed localhost address if
   browser tools are available. Otherwise give a clickable local URL. Restart after env changes.
6. Check the page and API routes without printing tokens, keys, full API responses or account
   data. If credentials are missing, explain the setup requirement rather than modifying code.
7. Explain the first use: finish the welcome flow, choose push to talk or text, then explicitly
   select a visual source in the browser. Let the user approve microphone, camera and sharing.
8. Distinguish what was verified: page loaded, session token issued, agents listed, and an actual
   conversation. Do not call mocked tests proof of a working live conversation.
9. Finish with the local URL, one next action, and how to stop and restart the app. Do not bury
   the user in installation logs or framework details unless they ask.

## Boundaries

- Routine setup should not change source code, dependency versions or the lockfile.
- Never print, commit, screenshot or expose .env.local, API keys or auth tokens. Never put keys
  in browser code, VITE_ variables, URL parameters or command arguments.
- No three.ws website login or shared cookie secret is needed. The server keeps the API key and
  gives the browser a one-hour session token it signs itself. See the README's How it works section.
- Hosting is optional. Before deploying, explain that visitors use the configured three.ws account
  and that this starter does not include visitor sign-in.
- Keep public documentation and authored interface text in English. Preserve Unicode input and
  international keyboard support; test fixtures containing other scripts are not UI translations.

## Development

Use the scripts in package.json. For code changes, run the relevant tests and typecheck; also
run lint and format:check before handing off. Unit and browser tests use fake media and a fake
three.ws transport.
Production build credential checks require dummy canary values, never real credentials.
