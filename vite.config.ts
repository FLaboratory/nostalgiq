import { resolve } from "node:path";
import { defineConfig } from "vite";

const dir = (name: string) => resolve(import.meta.dirname, name);

export default defineConfig({
  root: "client",
  // Jede Installation bietet ihren eigenen Quellcode an.
  define: { __SOURCE_URL__: JSON.stringify(process.env.SOURCE_URL || "/quellcode.tgz") },
  // Die Lizenztexte der eingebauten Bibliotheken müssen mitgeliefert werden.
  build: { outDir: "../dist", emptyOutDir: true, license: { fileName: "lizenzen.txt" } },
  server: { fs: { allow: ["client", "shared", "node_modules"].map(dir) } },
});
