// Punktene på stedene: små, runde merker rett på punktet, så de synes uten å dekke kartet. Gult er noe å passe på,
// blått er der snøen skal. Det som er hentet fra Vegvesenet og ikke sett over, er bare en liten prikk.
// Hva merket betyr, står i boblen når man trykker på det.
import { kartmerke, MERKE_FLATE, MERKE_STR, MERKER } from "@spjelkdrift/theme";
import { memo, useEffect, useState } from "react";
import { View } from "react-native";
import { Marker } from "react-native-maps";
import Svg, { Circle, Path } from "react-native-svg";
import { punktType, type PunktType, type StedPunkt } from "../lib/stedsinfo";

const fargerFor = (kind: PunktType) =>
  kind === "snoplass" ? { bunn: kartmerke.sno, tegn: kartmerke.paaSno } : { bunn: kartmerke.varsel, tegn: kartmerke.paaVarsel };

export function PunktIkon({ punkt, str = 30 }: { punkt: Pick<StedPunkt, "kind">; str?: number }) {
  const { bunn, tegn } = fargerFor(punkt.kind);
  const m = MERKER[punkt.kind] ?? MERKER.hinder;
  return (
    <Svg width={str} height={str} viewBox={MERKE_FLATE}>
      <Circle cx={12} cy={12} r={11} fill={bunn} stroke={tegn} strokeWidth={1.5} />
      {m.fyll && <Path d={m.fyll} fill={tegn} />}
      {m.strek && <Path d={m.strek} fill="none" stroke={tegn} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  );
}

/** Trykkflaten er større enn merket, så det går an å treffe det. */
const TRYKK = 34;

const Punkt = memo(function Punkt({ punkt }: { punkt: StedPunkt }) {
  // Android tar et bilde av markøren. Merket må være tegnet først, ellers blir det tomt.
  const [tegnet, setTegnet] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setTegnet(true), 500);
    return () => clearTimeout(id);
  }, []);
  const dempet = punkt.confirmed === false;
  const prikk = MERKE_STR.dempet;
  return (
    <Marker
      coordinate={{ latitude: punkt.lat, longitude: punkt.lon }}
      title={punktType(punkt.kind).navn}
      description={[punkt.note, dempet && "Fra Vegvesenet, ikke bekreftet"].filter(Boolean).join(". ") || undefined}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={!tegnet}
      zIndex={dempet ? 1 : 2}
    >
      <View style={{ width: dempet ? 20 : TRYKK, height: dempet ? 20 : TRYKK, alignItems: "center", justifyContent: "center" }}>
        {dempet ? (
          <View style={{ width: prikk, height: prikk, borderRadius: prikk / 2, borderWidth: 1.5, backgroundColor: punkt.kind === "kum" ? kartmerke.dempet : kartmerke.varsel, borderColor: kartmerke.paaDempet }} />
        ) : (
          <PunktIkon punkt={punkt} str={MERKE_STR.vanlig} />
        )}
      </View>
    </Marker>
  );
});

export function StedPunkter({ punkter }: { punkter: StedPunkt[] }) {
  // Nøkkelen tar med alt som endrer utseendet, så kartet får en ny markør.
  return punkter.map((p) => <Punkt key={`${p.id}-${p.kind}-${p.confirmed}`} punkt={p} />);
}
