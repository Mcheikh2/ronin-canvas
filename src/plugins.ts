// The node types this build knows: the built-ins plus compiled-in plugins. Plugins are added here at build
// time; a drawing can name a type but can never bring code with it.

import { NodeTypeRegistry } from "./core/registry.ts";
import { BUILTIN_TYPES, type NodeTypeDefinition } from "./render/node-types.ts";
import { serviceStatusType } from "../examples/plugins/service-status/service-status.ts";

export const PLUGINS: readonly NodeTypeDefinition[] = [serviceStatusType];

export function createRegistry(plugins: readonly NodeTypeDefinition[] = PLUGINS): NodeTypeRegistry<NodeTypeDefinition> {
  const registry = new NodeTypeRegistry<NodeTypeDefinition>();
  for (const t of BUILTIN_TYPES) registry.register(t);
  for (const p of plugins) registry.register(p);
  return registry;
}
