import { decodeHTMLStrict } from "entities/decode";
import { Lexer, type MarkedToken, type Token } from "marked";

// Walk Markdown tokens directly. A link or image contributes its label without
// rendering HTML, fetching its target, or changing the saved comment.
function readTokens(tokens: Token[], separator = ""): string {
  const parts: string[] = [];
  let hiddenTag: string | undefined;
  for (const token of tokens) {
    if (token.type === "html" && !token.block) {
      if (hiddenTag) {
        if (/^<\/(script|style)\s*>$/i.exec(token.raw)?.[1].toLowerCase() === hiddenTag) hiddenTag = undefined;
      } else {
        hiddenTag = /^<(script|style)(?=[\s>])/i.exec(token.raw)?.[1].toLowerCase();
      }
    }
    if (hiddenTag) continue;
    // The stock lexer has no custom token extensions.
    const text = readToken(token as MarkedToken);
    if (text) parts.push(text);
  }
  return parts.join(separator);
}

function readToken(token: MarkedToken): string {
  switch (token.type) {
    case "strong": case "em": case "del": case "link": case "image":
    case "heading": case "paragraph":
      return readTokens(token.tokens);
    case "blockquote": case "list_item":
      return readTokens(token.tokens, "\n");
    case "list":
      return token.items.map((item, index) => {
        const number = token.ordered ? `${Number(token.start) + index}. ` : "";
        const check = item.task ? (item.checked ? "Checked: " : "Unchecked: ") : "";
        return number + check + readToken(item);
      }).join("\n");
    case "table":
      return [token.header, ...token.rows].map(row =>
        row.map(cell => readTokens(cell.tokens)).join(", ")
      ).join("\n");
    case "text":
      return token.tokens ? readTokens(token.tokens) : decodeHTMLStrict(token.text);
    case "codespan": case "code": case "escape":
      return token.text;
    case "br":
      return "\n";
    case "html":
      if (token.block) return readTokens(Lexer.lexInline(token.text));
      return /^<(?:br|hr)\b/i.test(token.raw) ? "\n" : "";
    case "checkbox": case "space": case "hr": case "def":
      return "";
  }
}

export function spokenMarkdown(markdown: string): string {
  return readTokens(Lexer.lex(markdown), "\n\n").trim();
}
