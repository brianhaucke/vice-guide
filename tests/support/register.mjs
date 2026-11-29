// Test setup for `npm test`. Registers a resolve hook so plain Node can load
// the app's TypeScript the way Next does.
import { register } from "node:module";

register("./resolve-hook.mjs", import.meta.url);
