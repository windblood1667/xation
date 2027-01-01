<p align="center">
  <img src="../site/mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">Write a Plugin</h1>

<p align="center">
  <strong>English</strong> · <a href="plugin-authoring.zh-CN.md">简体中文</a>
</p>

---

Five-minute version: copy `examples/hello/` into `plugins/`, rename it, and boot.

## What a Plugin Is

A directory with at least two files:

```
plugins/hello/
├── manifest.json   # Identity & dependency declarations
├── index.ts        # Entry point
└── contracts/      # Optional: companion contracts carried by participating plugins
```

`manifest.json`:

```json
{
  "name": "hello",
  "version": "0.0.1",
  "main": "index.ts",
  "requires": { "model-router": "^0.1.0" }
}
```

- `requires`: Required plugin names (or kernel builtin `host`) and semver ranges; startup fails if a requirement is unsatisfied.
- `optionalRequires`: Optional plugin names; bound and ordered when present, skipped when absent. Check with `runtime.has(name)` or `available()`.
- `console`: Set `true` for a console plugin that takes over stdio; the kernel boots it after eager hub-attaching plugins are ready.

There is no `provides` / capability-name registry in the kernel. When multiple implementations share a contract (models, tools, sessions, slash commands), they attach to a hub plugin (`model-router`, `tool-hub`, `session-router`, `command-hub`) via `attachToHub` or are bridged by an adapter plugin.

## Entry Point

```ts
import { serve } from '../../sdk/src/index.ts'

await serve({
  name: 'hello',
  version: '0.0.1',
  methods: {
    hello: (payload) => ({ text: 'Hello' }),
  },
})
```

`serve` opens a local data endpoint, connects to the host control channel, and completes the handshake automatically.

Methods can return a plain value or an async generator (streaming):

```ts
async *stream(payload) {
  yield { type: 'text', text: 'Hel' }
  yield { type: 'text', text: 'lo' }
}
```

## Calling Other Plugins

```ts
const runtime = await serve({ ... })
const model = runtime.client('model-router')

for await (const chunk of model.stream('stream', { messages: [...] })) {
  // ...
}
```

Declare the exact plugin (or hub plugin) name you depend on and have tested against. To plug in an alternative backend without changing consumers, attach it to the hub plugin (`model-router`, `tool-hub`, `session-router`, `command-hub`) or write a small translator/adapter plugin.

## Companion Contracts

When sharing an interchangeable contract across plugins, place its contract inside your plugin's own `contracts/<contract>/` directory (message shapes, semantics, and conformance assertions). Import only from inside your plugin directory—never look for a repository-wide shared contract directory.

- With only a single implementation, keep the agreement inside the plugin's own API.
- Once a second real implementation or third independent consumer exists, each participating plugin carries an identical copy of the companion contract and runs conformance tests under its own `test/`.
- Copies for the same contract name must match byte-for-byte; `lint:generic` rejects drift and symlinks to a shared directory.
- If the shape or semantics genuinely differ, give the new contract a distinct name and add a separately named compatibility bridge plugin. Never reuse an official plugin package name for a bridge.

## Cancellation

The second argument to every method carries `signal`. Check it during long-running work and forward it to downstream `stream` calls.

## Inline Editing (TUI kit)

When rendering lists or settings pages, reuse the TUI kit's standard inline editor instead of spawning a separate input box:

- `createInlineInput(value, cursor, mask)`: single-line input + cursor (`mask` for secrets).
- `inlineInputKey(input, key)`: returns updated state plus `submit` / `cancel` (`Enter` submits, `Esc` cancels).
- `selectRows` options `input` + `inputIndex`: place the inline editor directly on the selected row (`prefix` sets the label).
- `renderInlineInput(input, theme)`: reuse the exact same cursor and mask rendering.

Principle: moving the cursor onto a row lets the user type in place without jumping to a separate form.

## Registering Settings

If a plugin exposes user-editable values in `/config`, declare a `settings-file` dependency and register them at startup instead of hardcoding them in the terminal plugin:

```ts
const settings = runtime.client('settings-file')
await settings.call('register', {
  plugin: 'my-plugin',
  items: [
    { key: 'my-plugin.mode', label: 'Mode', kind: 'choice', values: ['auto', 'manual'], default: 'auto' },
    { key: 'my-plugin.path', label: 'Path', kind: 'text', default: '' },
  ],
})
```

`kind` supports `boolean`, `choice`, `text`, and `secret`. The terminal plugin renders registered items in `/config`; read values via `settings.get` / `settings.all`.

## Registering UI Components

To place plugin content inside a terminal layout, declare `ui-hub` in `optionalRequires` and carry a copy of `contracts/ui/`. Register components with `ui.call('registerComponent', ...)` and variables with `registerVariable`. Terminal themes reference component IDs, and click actions route back via `ui.invoke`. See [terminal-themes.md](terminal-themes.md) for full details.

## Installing

Drop the directory into `plugins/` and restart the kernel. Verify recognition with `xation plugins plugins` and check startup order with `xation plan plugins`.

## Testing

Keep pure logic in separate files (as in `tool-fs/tools.ts`) so you can run unit tests directly with `node --test`; keep `index.ts` focused on wiring.
