// Svaret på et utkall, likt enten det gis på kartet eller på skjermen varselet åpner. Kartet må vite det med en gang:
// svaret ligger i køen til det er sendt, og i mellomtiden sier serveren fortsatt «venter».
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { svarUtkall } from "./kjerne";
import { synkNa } from "./synk";

const svart = new Set<string>();
/** Ruten sjåføren sa ja til. Den velges neste gang kartet vises uten tur. */
let rute: string | null = null;

export const harSvart = (id: string) => svart.has(id);

export function taRuten(): string | null {
  const id = rute;
  rute = null;
  return id;
}

export async function svarPaaUtkall(u: Pick<Schemas["Callout"], "id"> & { route_id?: string | null }, svar: "ja" | "nei") {
  svart.add(u.id);
  if (svar === "ja") rute = u.route_id ?? null;
  else rute = null;
  await svarUtkall(u.id, svar);
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  void synkNa();
}
