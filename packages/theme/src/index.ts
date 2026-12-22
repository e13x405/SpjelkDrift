// Designtokens for web og mobil. Kilden er tokens.json.
// Regler fra designet: Miami-blå (action) aldri som stor flate eller som tekst på hvit bunn,
// alltid mørk tekst (onAction) på knappene, én hovedhandling per skjerm.
import tokens from "../tokens.json";

export type ColorName = keyof typeof tokens.color.light;
export type Scheme = "light" | "dark";
export type Palette = Record<ColorName, string>;

export const colors: Record<Scheme, Palette> = tokens.color;
export const radius = tokens.radius;
export const size = tokens.size;
export const font = tokens.font;
/** Merkene i kartet. Formene ligger i kartmerke.ts. */
export const kartmerke = tokens.kartmerke;
export * from "./kartmerke";
/** Appens egne verdier, lagt oppå de felles. */
export const mobil = tokens.mobil;
