import assert from "node:assert/strict";
import test from "node:test";
import { spokenMarkdown } from "./ui/spokenMarkdown.ts";

test("speaks visible prose, labeled links and image descriptions in reading order", () => {
  const markdown = "## **Ready**\n\n> Read the [*setup* guide][guide] &amp; check ![the diagram](chart.svg)."
    + "\n\n---\n\n[guide]: https://example.com/install \"internal title\"";
  assert.equal(spokenMarkdown(markdown), "Ready\n\nRead the setup guide & check the diagram.");
});

test("keeps list order, task state and table cells without reciting the layout", () => {
  const markdown = "3. Prepare\n   - [x] Install\n   - [ ] Review\n4. Ship\n\n"
    + "| Agent | State |\n|:---|---:|\n| **Voice** | Ready |";
  assert.equal(spokenMarkdown(markdown), "3. Prepare\nChecked: Install\nUnchecked: Review\n4. Ship\n\nAgent, State\nVoice, Ready");
});

test("retains literal punctuation, code contents and escaped Markdown", () => {
  const body = "C# costs $5; 2 * 3 < 7; file_name. Use `a ** b` or \\*literally\\*."
    + "\n\n```sh\nprintf '%s' '# heading &amp; **bold**'\n```";
  assert.equal(spokenMarkdown(body), "C# costs $5; 2 * 3 < 7; file_name. Use a ** b or *literally*."
    + "\n\nprintf '%s' '# heading &amp; **bold**'");
});

test("omits markup-only content and leaves breaks between visible lines", () => {
  assert.equal(spokenMarkdown("<!-- internal note -->\n\n---\n\n![](private.png)"), "");
  assert.equal(spokenMarkdown("**First**<br>second<!-- hidden -->!"), "First\nsecond!");
  assert.equal(spokenMarkdown("<div>Visible<script>ignore me</script> text.</div>"), "Visible text.");
});
