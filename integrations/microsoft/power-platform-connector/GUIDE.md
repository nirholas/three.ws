# three.ws connector for Power Platform

A custom connector that lets Power Automate, Power Apps, Logic Apps and Copilot Studio make 3D models and talk to agents on [three.ws](https://three.ws).

## Actions

| Action | What it does |
|---|---|
| Generate a 3D model from text | Starts a model from a short description. Returns links, or a job id if it needs more time |
| Get generation job | Checks a job and returns the viewer, AR and GLB links when it is done |
| List my agents | Lists the agents in the signed-in account |
| Search public agents | Searches the public agent directory |
| Send a message to an agent | Sends one message and returns the reply |

Every connection signs in to three.ws with OAuth. An account is free.

## Install it

You need a Power Platform environment where you can create custom connectors, and the [Power Platform CLI](https://learn.microsoft.com/power-platform/developer/cli/introduction) (`pac`), signed in to that environment.

Use the CLI and not the import button in the maker portal. The portal drops the PKCE sign-in settings.

1. Make the properties file. The client id is a placeholder for now, because you only get the redirect URL once the connector exists.

   ```bash
   sed 's/${PP_OAUTH_CLIENT_ID}/pending-registration/' apiProperties.template.json > apiProperties.json
   ```

2. Create the connector.

   ```bash
   pac connector create --api-definition-file apiDefinition.swagger.json --api-properties-file apiProperties.json --icon-file icon.png
   ```

3. Open the connector in the maker portal and copy the redirect URL from its **Security** page.

4. Register a sign-in client for that exact URL.

   ```bash
   curl -s https://three.ws/oauth/register -H 'content-type: application/json' -d '{
     "client_name": "My Power Platform connector",
     "redirect_uris": ["<redirect URL>"],
     "grant_types": ["authorization_code", "refresh_token"],
     "token_endpoint_auth_method": "none",
     "scope": "profile agents:read offline_access"
   }'
   ```

   The answer has a `client_id`. It is a public PKCE client, so there is no secret to store.

5. Put the `client_id` in and update the connector.

   ```bash
   sed 's/${PP_OAUTH_CLIENT_ID}/<client_id>/' apiProperties.template.json > apiProperties.json
   pac connector update --connector-id <connector id> --api-properties-file apiProperties.json
   ```

6. Create a connection, sign in to three.ws and test each action.

## Templates

[`templates/`](templates/) has four Power Automate flows and a Copilot Studio agent that use this connector.

## Files

| File | What it is |
|---|---|
| `apiDefinition.swagger.json` | The five actions, as OpenAPI 2.0 with Microsoft's connector extensions |
| `apiProperties.template.json` | Sign-in settings, icon color and publisher |
| `icon.png` | Connector icon |
| [`schema/`](schema/) | The schemas both files are checked against |

Microsoft, Power Platform, Power Automate, Power Apps and Copilot Studio are trademarks of the Microsoft group of companies.
