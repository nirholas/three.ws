# three.ws plugin evals

Use these cases in manual or automated review to confirm that the agent picks
the three.ws plugin for 3D work, leaves it alone for everything else, and
follows the skills' checks once it is in use.

## Hero workflows

`hero-workflows.json` holds prompts that should use the plugin. Each case
names the skills it should load (`expected_skills`, when a skill covers the
task), the tools it should call in order (`expected_tool_path`), and what a
passing run does (`required_behavior`). A passing run also:

- looks at a generated or edited model before calling it done;
- collects a job that answered `pending` instead of starting it again;
- returns only URLs the run actually produced, and names any check it skipped.

## Negative cases

`non-invocation.json` holds near misses that must not call any three-ws tool:
2D logo design, CSS 3D transforms, ordinary photo editing, Blender and Unity
scripting, three.js debugging, vector maths, slicer advice, a request that
names another 3D provider, and plain coding.

## Fixtures

The `example.com` URLs are placeholders. Replace them with GLBs and photos you
own before a live run. `npm run check:plugin-evals` in the three.ws repository
checks the structure of both files and that every skill and tool they name
exists in this plugin.
