import tailwindcss from "@tailwindcss/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

if (process.env.TAURI_ENV_PLATFORM) process.env.VITE_DESKTOP = "1";

export default defineConfig({
	server: {
		port: 3001,
	},
	resolve: {
		tsconfigPaths: true,
	},
	build: {
		outDir: "dist",
	},
	plugins: [varlockVitePlugin(), tailwindcss(), viteReact()],
});
