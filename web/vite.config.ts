import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Arbeidstråden til MapLibre bygges som ES-modul (se src/kart/Kart.tsx).
  worker: { format: "es" },
  server: {
    // Lokalt kjører Rust-serveren på 8080. Samme domene gjør at innloggings-cookien virker.
    proxy: { "/api": "http://127.0.0.1:8080" },
  },
});
