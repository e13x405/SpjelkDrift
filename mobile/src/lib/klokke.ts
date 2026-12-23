/** «04.30», skrevet likt overalt i appen. */
export const klokke = (t: string | number | Date) =>
  new Date(t).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
