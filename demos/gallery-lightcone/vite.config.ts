// Standalone build of the gallery page: a portable folder (relative paths).
//   npx vite build --config demos/gallery-lightcone/vite.config.ts
import { resolve } from "node:path";
import { defineConfig } from "vite";

const here = import.meta.dirname;

export default defineConfig({
  root: here,
  base: "./",
  build: {
    outDir: resolve(here, "../../dist-gallery/black-hole-light-cones"),
    emptyOutDir: true,
  },
  worker: { format: "es" },
});
