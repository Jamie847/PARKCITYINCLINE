import { registerHooks } from "node:module";

// Node runs the TypeScript sources directly. This resolves imports the way the
// bundler does: "@/" is src/, and file extensions may be left out.
const src = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const target = specifier.startsWith("@/")
      ? new URL(specifier.slice(2), src).href
      : specifier;
    try {
      return nextResolve(target, context);
    } catch (error) {
      for (const extension of [".ts", ".js"]) {
        try {
          return nextResolve(target + extension, context);
        } catch {}
      }
      throw error;
    }
  },
});
