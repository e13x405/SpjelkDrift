// Appen uten skjermer: de samme leverandørene som i app/_layout.tsx, og en åpning inn til det skjermene bruker.
import "../src/lib/gps";
import { createElement } from "react";
import { create } from "react-test-renderer";
import * as kjerne from "../src/lib/kjerne";
import * as kjoring from "../src/lib/kjoring";
import * as lager from "../src/lib/lager";
import { SessionProvider, useSession } from "../src/lib/session";
import { sesongdrift } from "../src/lib/sesongdrift";
import { TurProvider, useTur } from "../src/lib/tur";

export const app = { kjerne, kjoring, lager, sesongdrift, tur: null, okt: null };

function Titt() {
  app.tur = useTur();
  app.okt = useSession();
  return null;
}

/** Tegner appen, slik den gjør når den åpnes. Uten dette er den vekket i bakgrunnen, uten skjerm. */
export function apne() {
  create(createElement(SessionProvider, null, createElement(TurProvider, null, createElement(Titt))));
}
