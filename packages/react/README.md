# @three-ws/react

`@three-ws/react` is a React component library for embedding [three.ws](https://three.ws) 3D AI agents. It is for React developers who want a walking, controllable 3D avatar in their app without adding Three.js or WebGL themselves.

React components for embedding [three.ws](https://three.ws) 3D AI agents. Drop a
walking 3D avatar into any React app in two lines: no Three.js, no WebGL setup,
no build config. The 3D runtime lives inside three.ws and renders through a
cross-origin iframe that points at `https://three.ws/walk-embed`.

```bash
npm install @three-ws/react
```

## Quick start

```jsx
import { Agent3D } from '@three-ws/react';

export default function Page() {
  return <Agent3D agentId="your-agent-id" controls="joystick" />;
}
```

That's it. `<Agent3D>` renders a responsive 3D viewer (default `100%` × `600px`)
that loads your agent's avatar and lets visitors walk it around.

`WalkEmbed` is exported as an alias of `Agent3D` for backwards compatibility:

```jsx
import { WalkEmbed } from '@three-ws/react';
```

## Lifecycle & imperative control

```jsx
import { useRef } from 'react';
import { Agent3D } from '@three-ws/react';

export function Avatar() {
  const ref = useRef(null);

  return (
    <Agent3D
      ref={ref}
      agentId="your-agent-id"
      controls="joystick"
      width={480}
      height={720}
      onLoad={() => console.log('scene ready')}
      onError={(err) => console.error(err)}
    />
  );
}

// Later, drive the live embed:
ref.current.setMotion('walk');     // 'idle' | 'walk' | 'run'
ref.current.setAvatar('av-1234');  // swap avatar live
ref.current.setSpeed(1.5);         // walk-speed multiplier (0.3-3)
ref.current.narrate('Hi there!');  // speech bubble over the avatar
ref.current.setEnvironment('studio');
ref.current.resetPose();
```

## Props

| Prop          | Type                                  | Default        | Description                                            |
|---------------|---------------------------------------|----------------|--------------------------------------------------------|
| `agentId`     | `string` (required)                   | n/a            | The three.ws agent ID whose avatar is rendered.        |
| `avatarId`    | `string`                              | n/a            | Override the agent's default avatar.                   |
| `baseUrl`     | `string`                              | `"https://three.ws"` | Embed origin (self-hosted / staging players).    |
| `controls`    | `"joystick" \| "keyboard" \| "none"`  | `"joystick"`   | Movement controls.                                     |
| `background`  | `string`                              | transparent    | `"transparent"` or a hex color like `"#1b1b1b"`.       |
| `environment` | `string`                              | `"studio"`     | Environment preset.                                    |
| `autoplay`    | `boolean`                             | `false`        | Autoplay an idle walk loop.                            |
| `ground`      | `boolean`                             | `true`         | Show the shadow ground disc.                           |
| `orbit`       | `boolean`                             | `true`         | Allow orbit drag on desktop.                           |
| `speed`       | `number`                              | `1`            | Walk-speed multiplier (0.3-3), applied once ready.     |
| `width`       | `string \| number`                    | `"100%"`       | Container width (number → px).                         |
| `height`      | `string \| number`                    | `"600px"`      | Container height (number → px).                        |
| `onLoad`      | `() => void`                          | n/a            | Fires when the 3D scene is ready.                      |
| `onError`     | `(err: Error) => void`                | n/a            | Fires on load failure.                                 |
| `className`   | `string`                              | n/a            | CSS class on the wrapper `<div>`.                      |
| `style`       | `React.CSSProperties`                 | n/a            | Inline styles on the wrapper `<div>`.                  |
| `title`       | `string`                              | three.ws title | Accessible title for the underlying iframe.            |

### Imperative handle (via `ref`)

| Method                    | Description                                  |
|---------------------------|----------------------------------------------|
| `sendMessage(msg)`        | Post an arbitrary message to the embed.      |
| `setAvatar(id)`           | Swap the rendered avatar live.               |
| `setMotion(motion)`       | `"idle" \| "walk" \| "run"`.                 |
| `setEnvironment(env)`     | Switch the environment preset live.          |
| `setSpeed(value)`         | Set the walk-speed multiplier (0.3-3).       |
| `narrate(text)`           | Show a speech bubble above the avatar.       |
| `resetPose()`             | Recenter the avatar on the ground.           |
| `iframe`                  | The underlying `HTMLIFrameElement` (or null).|

## Security

Inbound `postMessage` events are accepted **only** from the three.ws origin and
**only** from this component's own iframe; messages from any other origin or
window are ignored. This is enforced regardless of which `onLoad`/`onError`
handlers you pass.

## TypeScript

Types ship with the package (`Agent3DProps`, `Agent3DHandle`, `Agent3DControls`).
No `@types` install needed.

## Requirements

`react` and `react-dom` `>= 17` are peer dependencies; the package never bundles
its own React.

## Links

- Full docs: <https://three.ws/docs>
- Live embed configurator: <https://three.ws/embed/walk>
- Live player: <https://three.ws/walk-embed>

## FAQ

### Do I need an API key or account to use @three-ws/react?

The package itself needs no key and makes no network calls: it renders an iframe that loads `https://three.ws/walk-embed` and passes your `agentId` (or `avatarId`) as the `avatar` query parameter. Nothing in the component reads an API key or token.

### How do I use it in Next.js or with server rendering?

`<Agent3D>` renders plain iframe markup, and the `message` listener is attached in `useEffect`, so it renders on the server without touching `window`. The package does not add a `"use client"` directive, so in the Next.js App Router import it from a file that starts with `"use client"`.

### How do I change the avatar, motion or speed after it has loaded?

Pass a `ref` and call the handle methods: `setAvatar(id)`, `setMotion('idle' | 'walk' | 'run')`, `setSpeed(0.3 to 3)`, `setEnvironment(env)`, `narrate(text)` and `resetPose()`. Changing the `agentId`, `avatarId`, `controls`, `background`, `environment`, `autoplay`, `ground` or `orbit` props rebuilds the iframe URL, which reloads the embed. `speed` is sent to the embed once it reports ready.

### How do I know when the avatar has finished loading, or failed?

Use `onLoad`, which fires when the embed posts `walk:ready`, and `onError`, which receives an `Error` when the embed posts `walk:error`. The component only listens to messages from the embed origin and from its own iframe.

### Can I point it at a self-hosted or staging player?

Yes. Set `baseUrl` (default `https://three.ws`); the iframe path stays `/walk-embed`, and only messages from that origin are trusted.

### How is this different from the `<agent-3d>` web component?

`@three-ws/react` is a thin wrapper around the walk embed player: it walks an avatar around inside an iframe and exposes a small ref API. It does not load the agent runtime into your page. Use the three.ws web component docs at <https://three.ws/docs> if you need the full in-page element.

### Why is the avatar not showing up?

Check that `agentId` is set (it is the only required prop), that the container has a non-zero size (the defaults are `100%` wide and `600px` tall, so a parent with no width can collapse it), and that your Content Security Policy allows framing `https://three.ws` (`frame-src`).

## License

Apache-2.0. See [LICENSE](./LICENSE).
