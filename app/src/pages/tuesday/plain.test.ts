import { describe, expect, it } from "vitest";
import { plain } from "./Comments";

describe("plain", () => {
  it("keeps the text, drops markup and decodes entities once", () => {
    expect(plain("<p>one</p><p>two &amp; <b>three</b></p>")).toBe("one\ntwo & three");
    expect(plain("a&nbsp;b &amp;lt;x&amp;gt;")).toBe("a b &lt;x&gt;");
    expect(plain("<scr<script>ipt>alert(1)</script>ok")).not.toContain("<script");
  });
});
