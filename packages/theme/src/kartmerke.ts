// Merkene i kartet, felles for web og app. Små og runde, rett på punktet, så de synes uten å dekke kartet.
// Tegnet i en flate på 24 × 24. Symbolene er enkle nok til å kjennes igjen i 20 piksler.

export const MERKE_FLATE = "0 0 24 24";
/** Bredden i kartet: vanlig, og den lille prikken for det ingen har sett over. */
export const MERKE_STR = { vanlig: 22, dempet: 10 };

export type Merketegning = { fyll?: string; strek?: string };

export const MERKER: Record<"kum" | "fartshump" | "kant" | "hinder" | "snoplass", Merketegning> = {
  // Riller i et lokk.
  kum: { strek: "M8.5 9h7M7.5 12h9M8.5 15h7" },
  // Veien med en kul på, sett fra siden.
  fartshump: { fyll: "M6 15.5c3 0 3-6.5 6-6.5s3 6.5 6 6.5z" },
  // Et trinn opp.
  kant: { strek: "M6.5 15.5H12v-7h5.5" },
  hinder: { strek: "M12 7v6M12 16.5v.01" },
  // Pil ned: legg snøen her.
  snoplass: { strek: "M12 7v9M8.5 12.5L12 16l3.5-3.5" },
};
