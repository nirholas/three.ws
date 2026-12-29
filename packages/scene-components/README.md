# @three-ws/scene-components

Attach behaviours to three.js objects as data. You register a component once in code, store its settings as plain JSON on any object, and a runtime starts, updates and stops everything it finds in the scene.

The settings live on `object.userData.components`, so they are kept by `scene.toJSON()`, `Object3D.clone()` and glTF export. An editor can write them, a file can carry them, and any page that registers the same components can play them.

This package contains the registry and the runtime. It ships no ready-made components.

## Install

Not on npm yet. Pack it from a checkout of this repository, then install the file in your own project:

```bash
npm pack /path/to/three.ws/packages/scene-components
npm install ./three-ws-scene-components-0.1.0.tgz three
```

ES modules only. It has no dependencies and does not import three.js itself: it works on the scene you pass in. The tests pass with three.js 0.150 and 0.188. It runs in browsers and in Node 20 or newer.

## Example

Save as `example.mjs` and run `node example.mjs`. No browser is needed.

```js
import { Object3D, ObjectLoader, Scene } from 'three';
import { createSceneRuntime, registerComponent, validateComponentData, writeComponent } from '@three-ws/scene-components';

// 1. Define a behaviour.
registerComponent('spin', {
  label: 'Spin',
  schema: [
    { key: 'speed', type: 'number', min: 0, max: 10, label: 'Turns per second' },
    { key: 'axis', type: 'enum', options: ['x', 'y', 'z'] },
  ],
  defaults: { speed: 1, axis: 'y' },
  attach: (object, data) => ({ object, data }),
  update: ({ object, data }, dt) => {
    // Turn the object. Adding to one rotation angle can turn a loaded object backwards.
    object[`rotate${data.axis.toUpperCase()}`](data.speed * 2 * Math.PI * dt);
  },
});

// 2. Check some input and store it on an object.
const fan = new Object3D();
fan.name = 'fan';
const checked = validateComponentData('spin', { speed: '0.25' });
if (!checked.ok) throw new Error(checked.errors.join('; '));
writeComponent(fan, 'spin', checked.value);

// 3. Save the scene and load it again.
const scene = new Scene();
scene.add(fan);
const loaded = new ObjectLoader().parse(JSON.parse(JSON.stringify(scene.toJSON())));

// 4. Play it.
const runtime = createSceneRuntime({ scene: loaded });
await runtime.start();
runtime.update(0.5);
console.log(loaded.getObjectByName('fan').rotation.y.toFixed(3)); // 0.785

runtime.stop();
console.log(Math.abs(loaded.getObjectByName('fan').rotation.y).toFixed(3)); // 0.000
runtime.dispose();
```

In a page, call `runtime.update(dt)` from your render loop with the time since the last frame in seconds.

## Components

`registerComponent(name, definition)`. Names start with a lowercase letter and hold up to 48 letters, digits, `_` or `-`. Registering a name again replaces it for the next start.

| Field | |
|---|---|
| `attach(object, data, ctx)` | Required. Starts the behaviour and returns a handle of your choice, or a promise of one. `data` is a copy of the stored data merged over the defaults. |
| `update(handle, dt, ctx)` | Optional. Runs every frame once `attach` has finished. |
| `detach(handle, ctx)` | Optional. Runs on stop, last attached first. |
| `schema` | Optional list of fields, see below. |
| `defaults` | Optional default data. |
| `label`, `description` | Optional text for an editor to show. |

`update` and `detach` are not awaited, so keep them synchronous. If one returns a promise that fails, the failure is still reported.

`ctx` is `{ scene, camera, renderer, domElement, runtime, services }`.

### Schema fields

Each field is `{ key, type }` plus the options below. Other properties, such as `label`, are kept for your editor.

| Type | Accepts | Options |
|---|---|---|
| `enum` | one of `options` | `options` (required) |
| `number` | a finite number, or a string holding one | `min`, `max` |
| `integer` | the same, whole numbers only | `min`, `max` |
| `boolean` | `true` or `false` | |
| `string` | text | `maxLength`, default 200 |
| `vec3` | `[x, y, z]` or `{ x, y, z }`, returned as an array | |

## Data

| Function | |
|---|---|
| `writeComponent(object, name, data)` | Stores a copy of `data`. `null` removes it. Does not check the schema. |
| `readComponent(object, name)` | The stored data itself, or `null`. |
| `componentData(object, name)` | A copy merged over the defaults, or `null`. |
| `validateComponentData(name, data)` | `{ ok: true, value }` or `{ ok: false, errors }`. Fills in defaults and drops unknown keys. |
| `collectComponents(scene)` | Every `{ object, name, data }` in the scene, registered or not. |
| `getComponent(name)`, `listComponents()`, `unregisterComponent(name)` | Look up, list and remove definitions. |

Keep data to what JSON can hold. Anything else is lost when the scene is saved.

### Scenes you did not make

The runtime does not check stored data against the schema: `attach` receives what the file says. Clean a scene from an unknown source before you start it:

```js
for (const { object, name, data } of collectComponents(scene)) {
  const checked = validateComponentData(name, data);
  writeComponent(object, name, checked.ok ? checked.value : null);
}
```

This also removes components you have not registered, and puts every field that is not in the schema back to its default, so give each component a schema. A string field can still hold any text, so check addresses in your own `attach` before you load them.

`start()` attaches everything at once, with no limit. Check `collectComponents(scene).length` first, or a file with thousands of components can start thousands of downloads.

## Runtime

`createSceneRuntime({ scene, camera, renderer, domElement, services })`. Only `scene` is required.

| Member | |
|---|---|
| `start()` | Attaches every registered component in the scene. Resolves with the runtime when all attaches have finished or failed. Components that are ready run in the meantime. |
| `update(dt)` | Updates the components, then the services. Does nothing unless running. |
| `stop()` | Detaches everything and puts back the position, rotation, scale and visibility every object had at `start()`. The runtime can be started again. |
| `dispose()` | Stops, then disposes and removes the services. Cannot be started again. |
| `running` | `true` between `start()` and `stop()`. |
| `attached` | `{ name, object, handle }` for each component. `handle` is `null` while its attach is pending. |
| `errors` | See below. |
| `ctx`, `services` | What the components receive. |

Good to know:

- Components without a definition are skipped without an error.
- Components added to the scene while it runs are picked up at the next `start()`.
- Objects a component adds to the scene are not removed for you. Do that in `detach`.
- If the runtime stops while an async `attach` is waiting, the component is detached as soon as that `attach` finishes. Transforms are already restored by then, so move objects in `update`, not after an `await` in `attach`. After `dispose()` the services are gone too, so keep what `detach` needs in the handle.
- `start()` does nothing when a `detach` calls it during `stop()`. Call it after `stop()` returns.

### Errors

A failing component never stops the others or your render loop. Each failure is added to `runtime.errors` as `{ phase, name, object, message, error }`, where `phase` is `attach`, `update`, `detach` or `dispose`, `object` is the object's name or uuid (`null` for a service) and `error` is what was thrown. Nothing is logged, so look at this list.

A component or service whose `update` throws is not updated again until the next `start()`, which also empties the list. Async work from before a restart can still add its failure to the new list.

### Services

`services` is a `Map` for things components share, such as one physics world. The first component that needs one creates it:

```js
attach(object, data, ctx) {
  const world = ctx.services.get('physics') ?? ctx.services.set('physics', makeWorld()).get('physics');
  return world.add(object, data);
}
```

A service may have `update(dt, ctx)`, called once per frame, and `dispose()`, called by `runtime.dispose()`. Services stay alive across `stop()` and `start()`. In an async `attach`, create them before the first `await`; one created after the runtime was disposed is never disposed.

If you pass in your own `Map`, `dispose()` disposes its services and empties it too.

## Tests

```bash
npm install
npm test
```

## Licence

Apache-2.0, see [LICENSE](./LICENSE). The tests use [three.js](https://github.com/mrdoob/three.js) (MIT), which is not included.
