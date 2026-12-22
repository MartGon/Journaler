// @vitest-environment happy-dom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readOdt } from "./odt";
import { splitDays } from "./parse";

const NS = ["office", "style", "text", "table", "draw", "fo", "svg", "xlink"].map((p) => `xmlns:${p}="urn:${p}"`).join(" ");
const STYLES = `<office:document-styles ${NS}><office:styles>
  <style:style style:name="Heading_20_2" style:display-name="Heading 2" style:family="paragraph"><style:text-properties fo:font-weight="bold"/></style:style>
  <style:style style:name="Strong_20_Emphasis" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
</office:styles></office:document-styles>`;
const AUTOMATIC = `
  <style:style style:name="P1" style:family="paragraph" style:parent-style-name="Heading_20_2"/>
  <style:style style:name="T1" style:family="text" style:parent-style-name="Strong_20_Emphasis"><style:text-properties fo:font-style="italic"/></style:style>
  <style:style style:name="T2" style:family="text"><style:text-properties fo:font-weight="normal"/></style:style>
  <style:style style:name="T3" style:family="text" style:parent-style-name="Strong_20_Emphasis"><style:text-properties style:text-line-through-style="solid"/></style:style>
  <style:style style:name="T4" style:family="text"><style:text-properties style:text-line-through-style="none"/></style:style>
  <text:list-style style:name="L1"><text:list-level-style-number text:level="1" style:num-format="1"/><text:list-level-style-bullet text:level="2"/></text:list-style>`;

const odt = (body: string, extra: Record<string, Uint8Array> = {}) => {
  const zip = zipSync({
    "content.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:automatic-styles>${AUTOMATIC}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`,
    ),
    "styles.xml": strToU8(STYLES),
    ...extra,
  });
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
};
const html = (body: string) => readOdt(odt(body)).html;

describe("reading .odt files", () => {
  it("finds headings through paragraph styles, without their bold", () => {
    expect(html(`<text:p text:style-name="P1">30/09 Wed - Lunch</text:p><text:p/>`)).toBe("<h2>30/09 Wed - Lunch</h2>");
    expect(html(`<text:h text:outline-level="3">Evening</text:h>`)).toBe("<h3>Evening</h3>");
  });

  it("resolves inherited bold and italic", () => {
    expect(html(`<text:p>a <text:span text:style-name="T1">b<text:span text:style-name="T2">c</text:span></text:span></text:p>`)).toBe(
      "<p>a <strong><em>b</em></strong><em>c</em></p>",
    );
  });

  it("reads crossed-out text", () => {
    const span = (style: string) => `<text:span text:style-name="${style}">x</text:span>`;
    expect(html(`<text:p>${span("T3")}${span("T4")}</text:p>`)).toBe("<p><strong><s>x</s></strong>x</p>");
  });

  it("reads numbered and nested lists", () => {
    const list = `<text:list text:style-name="L1">
      <text:list-item><text:p>one</text:p></text:list-item>
      <text:list-item><text:list><text:list-item><text:p>deeper</text:p></text:list-item></text:list></text:list-item>
      <text:list-item><text:p>two</text:p></text:list-item></text:list>`;
    expect(html(list)).toBe("<ol><li><p>one</p><ul><li><p>deeper</p></li></ul></li><li><p>two</p></li></ol>");
  });

  it("treats numbered headings as headings", () => {
    expect(html(`<text:list><text:list-item><text:h text:outline-level="1">14/12/2026</text:h></text:list-item></text:list>`)).toBe("<h1>14/12/2026</h1>");
  });

  it("keeps breaks, spaces, safe links and footnotes; drops comments, deletions and the table of contents", () => {
    expect(html(`<text:p>a<text:s text:c="2"/>b<text:line-break/>c &lt;d&gt;</text:p>`)).toBe("<p>a b<br>c &lt;d&gt;</p>");
    expect(html(`<text:p><text:a xlink:href="https://x.test/?a=1&amp;b=2">x</text:a><text:a xlink:href="javascript:alert(1)">y</text:a></text:p>`)).toBe(
      '<p><a href="https://x.test/?a=1&amp;b=2">x</a>y</p>',
    );
    expect(html(`<text:p>Said<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>twice</text:p></text:note-body></text:note>.</text:p>`)).toBe(
      "<p>Said (twice).</p>",
    );
    expect(
      html(`<text:tracked-changes><text:p>gone</text:p></text:tracked-changes><text:table-of-content><text:index-body><text:p>14/12/2026 1</text:p></text:index-body></text:table-of-content>
        <text:section><text:p>Kept<office:annotation><text:p>note to self</text:p></office:annotation></text:p></text:section>`),
    ).toBe("<p>Kept</p>");
  });

  it("stores a repeated image once, captions included, and reports linked ones", async () => {
    const frame = (href: string) => `<draw:frame><draw:image xlink:href="${href}"/></draw:frame>`;
    const source = readOdt(
      odt(
        `<text:p>14/12/2026</text:p><text:p>${frame("Pictures/a.png")}${frame("https://x.test/b.png")}</text:p>
         <text:p><draw:frame><draw:text-box><text:p>${frame("./Pictures/a.png")}Lake</text:p></draw:text-box></draw:frame></text:p>`,
        { "Pictures/a.png": new Uint8Array([1, 2, 3]) },
      ),
    );
    expect(source.images.size).toBe(1);
    expect([...source.images.values()][0]!.type).toBe("image/png");
    expect(source.warnings).toEqual(["1 linked image (not embedded in the file) was left out."]);
    const { days } = splitDays(source, { mode: "dates", date: "2026-01-01", fallbackYear: 2026, order: "dmy" });
    expect(days[0]!.images).toEqual([...source.images.keys()]);
    expect(days[0]!.markdown).toContain("Lake");
  });

  it("explains files it can't read", () => {
    expect(() => readOdt(new TextEncoder().encode("nope").buffer as ArrayBuffer)).toThrow("isn't a valid .odt");
    expect(() => readOdt(odt("", { "META-INF/manifest.xml": strToU8("<manifest:encryption-data/>") }))).toThrow("password");
  });
});
