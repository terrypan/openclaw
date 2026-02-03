import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { emptyPluginConfigSchema } from "openclaw/plugin-sdk";
import { viberDock, viberPlugin } from "./src/channel.js";
import { handleViberWebhookRequest } from "./src/monitor.js";
import { setViberRuntime } from "./src/runtime.js";

const plugin = {
  id: "viber",
  name: "Viber",
  description: "Viber channel plugin (Bot API, webhook-only)",
  configSchema: emptyPluginConfigSchema(),
  register(api: OpenClawPluginApi) {
    setViberRuntime(api.runtime);
    api.registerChannel({ plugin: viberPlugin, dock: viberDock });
    api.registerHttpHandler(handleViberWebhookRequest);
  },
};

export default plugin;
