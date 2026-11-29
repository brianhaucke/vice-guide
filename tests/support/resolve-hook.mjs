// Lets plain Node resolve imports the way Next does: "@/..." from the project
// root and extensionless ".ts" files. "server-only" (provided by Next's
// bundler, not installed as a package) resolves to an empty module.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {};", shortCircuit: true };
  let target = specifier;
  if (target.startsWith("@/")) target = pathToFileURL(path.join(root, target.slice(2))).href;
  const local = target.startsWith(".") || target.startsWith("file:");
  if (local && !path.extname(target)) {
    const base = target.startsWith("file:") ? fileURLToPath(target) : fileURLToPath(new URL(target, context.parentURL));
    for (const extension of [".ts", ".tsx"]) {
      if (existsSync(base + extension)) return next(pathToFileURL(base + extension).href, context);
    }
  }
  return next(target, context);
}
