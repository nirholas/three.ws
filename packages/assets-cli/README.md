# @three-ws/assets

`@three-ws/assets` is a command-line tool and small Node library that searches the free three.ws catalog of 3D props, rigged characters and motion clips and adds the one you pick to your web or game project, with code that renders it.

Find a ready-made 3D prop, rigged character, or motion clip on [three.ws](https://three.ws)
and put it in your project, with the code that renders it.

Free and public. No account, no API key, no payment, nothing to sign up for. The catalog it
searches is the platform's published CC0 object library, ready-made character library, and
motion-clip library: thousands of assets and growing. `GET https://three.ws/api/catalog?limit=1`
returns the live count as `total`.

```bash
npx @three-ws/assets search wooden chair --kind object
npx @three-ws/assets add object:painted_wooden_chair_01
```

The second command downloads the GLB into `public/three-ws/` and prints this, ready to paste:

```html
<script
  type="module"
  src="https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js"
  integrity="sha384-wjsPzEO+lXOf7d9csIDfAQpPt2OKuUU3m0K9qsdKIuzX4N8czSF6hdh23eAbZa3p"
  crossorigin="anonymous"
></script>

<model-viewer
  src="/three-ws/painted_wooden_chair_01.glb"
  alt="Painted Wooden Chair 01"
  camera-controls
  auto-rotate
  ar
  shadow-intensity="1"
  style="width:100%;height:420px"
></model-viewer>
```

Note the `src`: the snippet points at the copy on your disk, not at our CDN. Your site keeps
working if we are down.

## Install

Nothing to install. `npx @three-ws/assets <command>` runs the current version. To pin it:

```bash
npm install --save-dev @three-ws/assets
```

Requires Node `^22.20.0` or `>=24.5.0` (the range in `package.json`). It has no dependencies and uses the built-in `fetch`.

## Commands

### `search <terms…>`

Search all three libraries at once.

```bash
three-ws-assets search industrial lamp
three-ws-assets search wave --kind animation --limit 5
three-ws-assets search --kind character --json
```

| Flag | Meaning |
| --- | --- |
| `--kind <k>` | `object` (CC0 props), `character` (rigged humanoids), `animation` (motion clips) |
| `--category <c>` | Exact category, from the `categories:` line of a previous result |
| `--tag <t>` | Exact tag |
| `--limit <n>` | 1 to 50, default 12 |
| `--offset <n>` | Page offset, printed as `more:` when there are more results |
| `--json` | Raw JSON on stdout |
| `--api <origin>` | Catalog origin, default `https://three.ws` (see [Configuration](#configuration)) |

Every word of the query has to match something (title, name, tag, or category), which is what
keeps a two-word search precise. If nothing matches all of the words, you get the partial
matches with a warning on stderr rather than an empty list.

Exits `1` when nothing matches, so a script can branch on it. `--version` (or `-V`) prints the CLI version and `--help` (or `-h`) works on every command.

### `show <id>`

Print one item's facts plus paste-ready source, without downloading anything.

```bash
three-ws-assets show object:painted_wooden_chair_01
three-ws-assets show character:abe --framework three
three-ws-assets show animation:mx-wave-abc123 --json
```

With no `--framework` you get the one that fits the item and the names of the others. With
one, you get only that snippet, so `three-ws-assets show <id> --framework three > model.js`
produces a usable file.

### `add <id>`

Download the asset into your project and print the snippet rewritten to point at the local
copy.

```bash
three-ws-assets add object:painted_wooden_chair_01
three-ws-assets add object:painted_wooden_chair_01 --dir src/models --framework three
three-ws-assets add animation:mx-wave-abc123 --thumb
```

| Flag | Meaning |
| --- | --- |
| `--dir <path>` | Where to write. Defaults to `public/three-ws/` when the project has a `public/` directory, otherwise `three-ws-assets/` |
| `--framework <f>` | `agent-3d`, `model-viewer`, `three`, or `react` |
| `--thumb` | Download the thumbnail alongside the asset |
| `--force` | Overwrite a file whose contents changed since it was added |
| `--json` | Written paths, the local url, and the snippet, as JSON |

`add` is safe to put in a setup script:

- a re-run that would write identical bytes reports the file as already up to date and
  changes nothing;
- a file you edited after adding it is **never** overwritten without `--force`, and the
  command exits `1` instead;
- parent directories are created as needed.

When the target directory is not under a `public/` directory we cannot prove the file will be
served, so the snippet uses a project-relative path and the command says so on stderr.

Use `add` for props, not for Mixamo characters. It puts the file itself in your project, usually in
the site's public folder, and the Mixamo licence does not allow passing a character's file on. For
a character, run `three-ws-assets show <id>` and paste the snippet as it is, so the page loads the
character from its three.ws URL.

## Frameworks

| Framework | What you get |
| --- | --- |
| `model-viewer` | The `<model-viewer>` tag, build, and integrity hash the three.ws browse grids themselves render with. The default for props. |
| `agent-3d` | The `<agent-3d>` web component, pinned to the exact published version with its Subresource Integrity hash. Never `latest`. The default for rigged characters. |
| `three` | Plain three.js: `GLTFLoader` for a model, `THREE.AnimationClip.parse` for a motion clip. The default for clips. |
| `react` | The same wrapped as a React component, or a hook for a clip. |

## Licensing

Every object in the CC0 library is public domain: use it commercially, modify it, no
attribution required. Characters and motion clips carry their own `license` field, printed by
`show` and `add` and present in `--json` output. Check it before you download or ship one: the
ready-made characters are under Adobe's Mixamo licence, which does not allow passing the file on.

## Configuration

| Variable | Purpose |
| --- | --- |
| `THREE_WS_API` | Catalog origin. Defaults to `https://three.ws`. Also settable per call with `--api <origin>`. |
| `NO_COLOR` | Disable colored output (also `--no-color`). |
| `FORCE_COLOR` | Force color when stdout is not a TTY. |

## Programmatic use

The catalog client is exported, so a build script can skip the CLI:

```js
import { resolveApi, searchCatalog, fetchItem, downloadAsset } from '@three-ws/assets/api';

const origin = resolveApi();
const { items } = await searchCatalog(origin, { q: 'desk lamp', kind: 'object', limit: 5 });
const { item, snippets } = await fetchItem(origin, items[0].id);
const bytes = await downloadAsset(item.url);
```

Or talk to the endpoint directly: `GET https://three.ws/api/catalog?q=desk+lamp&kind=object`.

## The same catalog from an AI client

Every three.ws MCP client gets the same data through three free tools, `search_catalog`,
`get_catalog_item`, and `get_item_source`. Add the keyless studio server, which needs no
account, and ask for a chair in plain language:

```json
{ "mcpServers": { "three-ws-studio": { "type": "http", "url": "https://three.ws/api/mcp-studio" } } }
```

The main server at `https://three.ws/api/mcp` lists the same tools, but an MCP client that
adds it is asked to sign in to a three.ws account first.

See [docs/mcp.md](https://three.ws/docs/mcp) for the tool schemas.

## FAQ

### How do I add a 3D model to my website from the command line?

Run `npx @three-ws/assets search <terms>` to find an id, then `npx @three-ws/assets add <id>`. The GLB is downloaded into `public/three-ws/` (or `three-ws-assets/` when the project has no `public/`), and a snippet for `model-viewer`, `agent-3d`, three.js or React is printed with its `src` pointing at the local copy. For a Mixamo character, use `show <id>` instead and keep the three.ws URL in the snippet.

### Does it need an account, an API key or a payment?

No. The CLI only sends unauthenticated `GET` requests to `/api/catalog` on three.ws and downloads the files from the CDN URLs that response lists. There is no login step and nothing to sign.

### Can I use the downloaded assets commercially?

Objects in the CC0 library are public domain, so yes, with no attribution required. Characters and motion clips each carry their own `license` field, which `show` and `add` print and `--json` includes. Read it before you download or ship one. The Mixamo licence on the ready-made characters does not allow passing the file on, so load those from their three.ws URL.

### Which assets can I find, and which framework does each get?

There are three kinds: `object` (CC0 props), `character` (rigged humanoids) and `animation` (retargetable motion clips). Without `--framework`, a prop gets `model-viewer`, a character gets `agent-3d` and a clip gets `three`, and `--framework` can switch to `agent-3d`, `model-viewer`, `three` or `react` when the catalog offers that source for the item.

### Is it safe to run `add` again, or in a setup script?

Yes. A re-run that would write identical bytes reports the file as already up to date and changes nothing. If you edited the file since it was added, `add` exits `1` and leaves it alone unless you pass `--force`.

### Why does `search` exit with code 1 or show a warning?

It exits `1` when nothing matches, so a script can branch on it. Every word of your query has to match a title, name, tag or category, and when no item matches all the words you get the partial matches with a warning on stderr. Try fewer words, drop `--kind`, or use `--category` or `--tag` values from a previous result.

### Can I use it from code, or from an AI assistant?

From code, import `resolveApi`, `searchCatalog`, `fetchItem` and `downloadAsset` from `@three-ws/assets/api`. From an assistant, the same catalog is exposed as the free `search_catalog`, `get_catalog_item` and `get_item_source` MCP tools on the keyless studio server at `https://three.ws/api/mcp-studio`.

### Can I point it at a local or preview server?

Yes. Pass `--api http://localhost:3000` to any command or set `THREE_WS_API`, and the flag wins over the variable. The value must be an http or https origin, otherwise the command fails with a message saying so.

## License

The tool is Apache-2.0; the assets it downloads carry their own licenses, as
above.
