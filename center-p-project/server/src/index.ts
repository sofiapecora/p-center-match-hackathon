import { config, log } from "./config.ts";
import { createApp } from "./app.ts";

createApp().listen(config.port, config.host, () => {
  log.info({ url: `http://localhost:${config.port}`, demo: config.demo, hasCredential: config.hasKey() }, "Center P Match server ready");
});
