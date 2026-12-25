# Custom node types (plugins)

A node type is a TypeScript object compiled into the app. A drawing names the type of each node
(`"type": "example.service-status"`) and carries plain data for it; it can never bring code. This keeps
an opened file from running anything, and it is why plugins are registered at build time.

## The registry

`src/plugins.ts` builds the registry the app uses:

```ts
export const PLUGINS: readonly NodeTypeDefinition[] = [serviceStatusType];

export function createRegistry(plugins = PLUGINS) {
  const registry = new NodeTypeRegistry<NodeTypeDefinition>();
  for (const t of BUILTIN_TYPES) registry.register(t);
  for (const p of plugins) registry.register(p);
  return registry;
}
```

To add a type: write a module that exports a `NodeTypeDefinition`, add it to `PLUGINS`, rebuild.
`register` refuses a name that is not lower-case letters, digits, dashes and dots (64 characters at most)
and a name registered twice. Use a dotted prefix for your own types (`acme.queue-depth`).

## What a type provides

From `src/core/registry.ts` (`NodeTypeSpec`, the data side, usable without a DOM) and
`src/render/node-types.ts` (`NodeTypeDefinition`, which adds drawing):

| Member | Purpose |
| --- | --- |
| `type`, `label` | unique name; human name for menus and screen readers |
| `defaultSize`, `minSize`, `defaultText` | how a new node starts |
| `defaultData()` | the data of a new node |
| `validateData(raw)` | checks data from a file or the clipboard (untrusted); returns clean data or throws `DataError` |
| `textMode` | `"label"`, `"markdown"`, `"code"` or `"none"`: which editor `Enter` opens |
| `obstacle` | whether connectors route around nodes of this type |
| `describe(node)` | one line for the live region and keyboard navigation |
| `draw(node, env)` | draws on the canvas in world coordinates; `env` gives the context, zoom, a measurer, layout caches, `snap` and `line` helpers for crisp hairlines, and `setFont` |
| `svg(node, env)` | the same drawing as an SVG fragment; every piece of document text must go through `esc()` |
| `fields` | extra inspector fields bound to `node.data[key]` (`select`, `number`, `text`, `checkbox`) |
| `actions` | inspector buttons; each gets the node and a `PluginHost` |
| `fitContent(node, layouts)` | the size the node should take after its text or data changed |

Both `draw` and `svg` are used for exports (PNG uses `draw`, SVG uses `svg`), so a type looks the same on
screen and in files.

## What a plugin can reach

An action receives only the `PluginHost`:

```ts
interface PluginHost {
  pickTextFile(accept: string, maxBytes: number): Promise<{ name: string; text: string } | null>;
  updateData(nodeId: string, data: Record<string, unknown>, label: string): void; // one undo step, validated
  notify(message: string): void;
}
```

A plugin is ordinary code in the bundle, so this is a convention for well-behaved plugins, not a sandbox:
review a plugin as you would any dependency. The page's Content Security Policy still applies to it
(`connect-src 'none'`: no `fetch`, XHR, WebSocket or EventSource to anywhere; see SECURITY.md).

## The example: service status

`examples/plugins/service-status/service-status.ts` registers `example.service-status`: a panel listing
services with up / degraded / down / unknown, fed from a local JSON file that the user picks with
**Load status JSON...** in the inspector. `status.fixture.json` next to it is made-up fixture data and
says so (`"fixture": true`); the node then prints "FIXTURE DATA" in its footer, with the file name and the
time it was loaded, so a screenshot or export can never pass it off as a live system.

```json
{
  "fixture": true,
  "services": [
    { "name": "api-gateway", "status": "up", "detail": "p95 84 ms" },
    { "name": "billing-worker", "status": "down", "detail": "exit 137" }
  ]
}
```

The file is checked before use: at most 256 KB, at most 40 services, names and details of bounded length,
`status` one of the four states; anything else is refused with the reason and the node keeps its data.
Names are drawn as text, never as markup. The node also shows how to:

- validate stored data (`validateData`), so a damaged drawing opens with the data reset and a warning;
- draw rows with `flowText` and `drawRuns` and produce the same rows in SVG;
- add actions (`Load status JSON...`, `Clear data`) that change data as one undoable step.

Tests: `tests/unit/plugin.test.ts` (parsing, ten malformed files, markup kept as text, registry rules,
damaged data reset, an unknown type kept as a placeholder) and the end-to-end test "plugin node: loads
the fixture file through the picker" in `tests/e2e/app.e2e.test.mjs`. To see it, open the example
**Plugin: service status** from the empty sheet (after **New**), or add `#example=plugin` to the address.

## Types that are not installed

A drawing that names a type this build does not have still opens: the node is kept with its data and
drawn as a hatched placeholder ("node type not installed"), and saving writes it back unchanged.
