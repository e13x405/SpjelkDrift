// Lager tokens.css (CSS-variabler) fra tokens.json. Web-appen bruker variablene via Tailwind.
import { readFileSync, writeFileSync } from "node:fs";

const t = JSON.parse(readFileSync(new URL("../tokens.json", import.meta.url), "utf8"));
const kebab = (s) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const vars = (pal) => Object.entries(pal).map(([k, v]) => `  --sd-${kebab(k)}: ${v};`).join("\n");

const css = `/* Generert fra tokens.json av scripts/gen-css.mjs. Ikke rediger for hånd. */
:root {
  --sd-font: ${t.font.family};
  --sd-radius-control: ${t.radius.control}px;
  --sd-radius-card: ${t.radius.card}px;
  --sd-size-primary-button: ${t.size.primaryButton}px;
  --sd-size-touch-target: ${t.size.touchTarget}px;
  --sd-shadow-card: ${t.shadow.card};
  color-scheme: light;
${vars(t.color.light)}
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --sd-shadow-card: ${t.shadow.cardDark};
${vars(t.color.dark).replace(/^/gm, "  ")}
  }
}

:root[data-theme="dark"] {
  color-scheme: dark;
  --sd-shadow-card: ${t.shadow.cardDark};
${vars(t.color.dark)}
}
`;
writeFileSync(new URL("../tokens.css", import.meta.url), css);
console.log("tokens.css skrevet");
