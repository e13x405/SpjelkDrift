// Svaret på et utkall: når du er klar, og én stor knapp som sier det du svarer. Skal det kjøres et bestemt klokkeslett,
// er det ikke noe å velge.
import { useState } from "react";
import { View } from "react-native";
import type { Schemas } from "@spjelkdrift/api";
import { Knapp } from "./Knapp";
import { Segment } from "./Segment";
import { klokke } from "../lib/klokke";

type Om = "15" | "30" | "45" | "60";
const VALG: { verdi: Om; navn: string; etikett: string }[] = [
  { verdi: "15", navn: "15 min", etikett: "Klar om 15 minutter" },
  { verdi: "30", navn: "30 min", etikett: "Klar om 30 minutter" },
  { verdi: "45", navn: "45 min", etikett: "Klar om 45 minutter" },
  { verdi: "60", navn: "1 time", etikett: "Klar om en time" },
];

type Props = {
  /** Mangler uten dekning. Da vet vi ikke når det skal startes. */
  u?: Schemas["Callout"] | null;
  onSvar: (svar: "ja" | "nei", klar?: Date) => void;
};

export function UtkallSvar({ u, onSvar }: Props) {
  const [om, setOm] = useState<Om>("30");
  const start = u?.start_at ? new Date(u.start_at) : null;
  return (
    <View style={{ gap: 12 }}>
      {!start && <Segment valg={VALG} valgt={om} onVelg={setOm} />}
      <Knapp
        tekst={start ? `Jeg kommer ${klokke(start)}` : `Klar om ${om === "60" ? "1 time" : `${om} min`}`}
        onPress={() => onSvar("ja", start ?? new Date(Date.now() + Number(om) * 60_000))}
      />
      <Knapp variant="sekundar" tekst="Kan ikke" onPress={() => onSvar("nei")} />
    </View>
  );
}
