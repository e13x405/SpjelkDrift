// Turen for bedrifter med flere apper, der «Nå» er en egen side. Med bare Brøyting ligger turen på forsiden,
// i det samme kartet som før den startet. Da går lenker hit, som fra påminnelsen om en glemt tur, dit.
import { Redirect, router } from "expo-router";
import { useEffect } from "react";
import { Kartskjerm } from "../components/Kartskjerm";
import { useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";

export default function Tur() {
  const { tur } = useTur();
  const { ettKart } = useMeg();
  // Tilbake til forsiden som alt ligger under, ikke en ny ved siden av.
  useEffect(() => {
    if (ettKart) router.dismissTo("/");
  }, [ettKart]);
  if (ettKart) return null;
  return tur ? <Kartskjerm /> : <Redirect href="/" />;
}
