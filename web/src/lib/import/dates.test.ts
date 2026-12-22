import { describe, expect, it } from "vitest";
import { parseDateLine, parsePeriodHeading, type DateOrder } from "./dates";

const dmy: { fallbackYear: number; order: DateOrder } = { fallbackYear: 2024, order: "dmy" };
const parse = (text: string, options = dmy) => parseDateLine(text, options);
const date = (text: string, options = dmy) => parse(text, options)?.date ?? null;

describe("date lines", () => {
  it("reads English dates", () => {
    expect(date("Monday, 14 December 2026")).toBe("2026-12-14");
    expect(date("December 14th, 2026")).toBe("2026-12-14");
    expect(date("Mon. Dec. 14")).toBe("2024-12-14");
    expect(date("the 3rd of March 2025")).toBe("2025-03-03");
  });

  it("reads French dates", () => {
    expect(date("lundi 14 décembre 2026")).toBe("2026-12-14");
    expect(date("Le 1er janvier")).toBe("2024-01-01");
    expect(date("14 déc. 2026")).toBe("2026-12-14");
    expect(date("Mercredi 15 août")).toBe("2024-08-15");
  });

  it("reads Spanish dates", () => {
    expect(date("lunes, 14 de diciembre de 2026")).toBe("2026-12-14");
    expect(date("Miércoles 1º de enero")).toBe("2024-01-01");
    expect(date("sábado 3 de setiembre del 2022")).toBe("2022-09-03");
  });

  it("reads numeric dates in the chosen order", () => {
    expect(date("2026-12-14")).toBe("2026-12-14");
    expect(date("14/12/2026")).toBe("2026-12-14");
    expect(date("14.12.")).toBe("2024-12-14");
    expect(date("12/14/26", { fallbackYear: 2024, order: "mdy" })).toBe("2026-12-14");
    expect(date("12/14/26")).toBeNull(); // no 14th month
  });

  it("keeps a title after the date, with its accents", () => {
    expect(parse("14 décembre – Été à Lyon")).toEqual({ date: "2024-12-14", rest: "Été à Lyon", hasYear: false });
    expect(parse("2026-12-14: Día de playa")).toEqual({ date: "2026-12-14", rest: "Día de playa", hasYear: true });
    expect(parse("Dec 14 (Paris)")?.rest).toBe("Paris");
  });

  it("accepts the weekday after the date", () => {
    expect(parse("30/09 Wed - Ana’s last lunch")).toEqual({ date: "2024-09-30", rest: "Ana’s last lunch", hasYear: false });
    expect(parse("30/09/2026 Wed")).toEqual({ date: "2026-09-30", rest: "", hasYear: true });
    expect(parse("14 December (Monday): Lyon")).toMatchObject({ date: "2024-12-14", rest: "Lyon" });
    expect(parse("29/09 mar. – Été")).toMatchObject({ date: "2024-09-29", rest: "Été" });
    expect(parse("Dec 14 (Sunny)")?.rest).toBe("Sunny");
    expect(date("3/4 sunny spells")).toBeNull();
  });

  it("keeps commas and case in titles", () => {
    expect(parse("30/09 Wed - Lunch with Ana, Luis,  and Zoé")?.rest).toBe("Lunch with Ana, Luis,  and Zoé");
    expect(parse("Dec 14 (Paris, Lyon)")?.rest).toBe("Paris, Lyon");
  });

  it("recognises headings that group days", () => {
    expect(parsePeriodHeading("September")).toEqual({ year: null });
    expect(parsePeriodHeading("Diciembre de 2025")).toEqual({ year: 2025 });
    expect(parsePeriodHeading("2025")).toEqual({ year: 2025 });
    expect(parsePeriodHeading("September plans")).toBeNull();
  });

  it("ignores sentences, invalid dates and other text", () => {
    expect(date("December was cold")).toBeNull();
    expect(date("14 people came to dinner")).toBeNull();
    expect(date("Today I went to the market")).toBeNull();
    expect(date("31 February 2025")).toBeNull();
    expect(date("Notes")).toBeNull();
    expect(date("")).toBeNull();
  });
});
