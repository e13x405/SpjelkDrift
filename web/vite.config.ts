import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Lokalt kjører Rust-serveren på 8080. Samme domene gjør at innloggings-cookien virker.
    proxy: { "/api": "http://127.0.0.1:8080" },
  },
});
