import { TemplateFiles } from "./generate";

export type FileTab = "tpl" | "css" | "cs" | "ctx";

export type DraftFiles = {
  tpl: string;
  css: string;
  cs: string;
  ctx: string;
};

export type FileIssue = { tab: FileTab; line: number | null; message: string };

const NAME_RULE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const BANNED_TAGS = new Set(["script", "iframe", "object", "embed", "link", "style", "form"]);
const URL_ATTRIBUTES = new Set(["href", "src", "action", "formaction"]);
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
const UNSAFE_TEMPLATE =
  "The template is body content only. Scripts, frames, style tags and event handlers are not allowed.";
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

export const FILE_NOTES: Record<FileTab, string> = {
  tpl: "The HTML template, in the INLINE_HTML_TEMPLATE format: data-field fills an element from the credentialSubject, one element per field. Keys are flat, with no dots and no lists. Renamed and new data-field names are copied to the credentialSubject and @context.",
  css: 'The stylesheet for the HTML template. All styling goes here: the template itself has no style or link tags. Class names match the template. A seal or page background is a pasted image: background-image: url("data:image/png;base64,..."). An https address is not allowed.',
  cs: 'The credentialSubject is an object. Each property name is a data-field from the HTML template, and each value is { "key", "value" }. key is the label printed on the document and value is the text copied from it. A signature value is the same data:image base64 URL used on its img. Change a value and the preview above changes. The download keeps the fields and clears the values.',
  ctx: "The @context. Every field name in the HTML template must be defined here. Rename a term here and the HTML template follows.",
};

/** Puts each tag on its own indented line so a minified template is readable in the editor. */
export function formatMarkup(source: string): string {
  const text = source.replace(/\r\n/g, "\n").trim();
  if (!text.includes("<")) return text;
  const tokens = text.match(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+/g);
  if (!tokens || tokens.length < 2) return text;
  const lines: string[] = [];
  let depth = 0;
  tokens.forEach((token) => {
    const trimmed = token.replace(/\s+/g, " ").trim();
    if (!trimmed) return;
    if (trimmed.startsWith("</")) depth = Math.max(0, depth - 1);
    lines.push(`${"  ".repeat(depth)}${trimmed}`);
    if (trimmed.startsWith("<") && !trimmed.startsWith("</") && !trimmed.startsWith("<!--")) {
      const name = /^<([a-zA-Z][\w-]*)/.exec(trimmed)?.[1]?.toLowerCase() || "";
      if (!VOID_TAGS.has(name) && !/\/>$/.test(trimmed)) depth += 1;
    }
  });
  return lines.join("\n");
}

const SAFE_CSS_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/]+={0,2}$/i;

/** `{`, `}`, or the end of the text. `;` stays allowed so a data:image mime type is kept. */
function declarationBoundary(text: string, from: number): number {
  const next = text.slice(from).search(/[{}]/);
  return next < 0 ? text.length : from + next;
}

/**
 * The argument of a url() at `start`, and the index just after that url().
 * The end stays inside this declaration. A missing ")" does not run into a later url().
 */
function cssUrlAt(text: string, start: number): { end: number; value: string } | null {
  const open = text.indexOf("(", start);
  if (open < 0) return null;
  let cursor = open + 1;
  while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
  const quote = text[cursor] === '"' || text[cursor] === "'" ? text[cursor] : "";
  if (quote) cursor += 1;
  const valueStart = cursor;
  const limit = declarationBoundary(text, valueStart);
  if (quote) {
    while (cursor < limit) {
      if (text[cursor] === "\\") {
        cursor += skipCssEscape(text, cursor);
        continue;
      }
      if (isCssNewline(text, cursor)) return { end: cursor, value: text.slice(valueStart, cursor + 1) };
      if (text[cursor] === quote) {
        const value = text.slice(valueStart, cursor).trim();
        let close = cursor + 1;
        while (close < limit && /\s/.test(text[close])) close += 1;
        if (text[close] !== ")") return { end: close, value };
        return { end: close + 1, value };
      }
      cursor += 1;
    }
    return { end: limit, value: text.slice(valueStart, limit).trim() };
  }
  const valueEnd = text.indexOf(")", valueStart);
  if (valueEnd < 0 || valueEnd > limit) return { end: limit, value: text.slice(valueStart, limit).trim() };
  return { end: valueEnd + 1, value: text.slice(valueStart, valueEnd).trim() };
}

/**
 * A CSS string at `index`, and the index just after it.
 * A finished string is kept whole. An unclosed one stops at the declaration or the line.
 */
function cssStringAt(text: string, index: number): { value: string; end: number } {
  const quote = text[index];
  let cursor = index + 1;
  while (cursor < text.length) {
    if (text[cursor] === "\\" && isCssNewline(text, cursor + 1)) {
      cursor += skipCssEscape(text, cursor);
      continue;
    }
    if (text[cursor] === "\\") {
      cursor += cursor + 1 < text.length ? 2 : 1;
      continue;
    }
    if (isCssNewline(text, cursor) || text[cursor] === quote) break;
    cursor += 1;
  }
  if (cursor < text.length && text[cursor] === quote) return { value: text.slice(index + 1, cursor), end: cursor + 1 };
  const limit = cursor;
  const boundary = text.slice(index + 1, limit).search(/[;{}]/);
  const end = boundary < 0 ? limit : index + 1 + boundary;
  const includeBreak = boundary < 0 && limit < text.length && isCssNewline(text, limit);
  return { value: text.slice(index + 1, includeBreak ? limit + 1 : end), end };
}

/** Breaks a minified stylesheet into one declaration per line. */
export function formatStylesheet(source: string): string {
  const text = source.replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  const lines: string[] = [];
  let depth = 0;
  let buffer = "";
  let index = 0;
  const push = (value: string) => {
    const chunk = value.trim();
    if (chunk) lines.push(`${"  ".repeat(depth)}${chunk}`);
  };
  while (index < text.length) {
    if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      const comment = text.slice(index, end === -1 ? text.length : end + 2);
      push(buffer);
      buffer = "";
      push(comment.replace(/\s+/g, " ").trim());
      index += comment.length;
      continue;
    }
    if (/^url\s*\(/i.test(text.slice(index))) {
      const parsed = cssUrlAt(text, index);
      if (parsed && parsed.end > index) {
        buffer += text.slice(index, parsed.end);
        index = parsed.end;
        continue;
      }
    }
    const quote = text[index];
    if (quote === '"' || quote === "'") {
      const end = text.indexOf(quote, index + 1);
      const literal = text.slice(index, end === -1 ? text.length : end + 1);
      buffer += literal;
      index += literal.length;
      continue;
    }
    const char = text[index];
    if (char === "{") {
      push(`${buffer.trim()} {`);
      buffer = "";
      depth += 1;
    } else if (char === "}") {
      const pending = buffer.trim();
      if (pending) push(pending.includes(":") && !pending.endsWith(";") ? `${pending};` : pending);
      buffer = "";
      depth = Math.max(0, depth - 1);
      lines.push(`${"  ".repeat(depth)}}`);
    } else if (char === ";") {
      push(`${buffer};`);
      buffer = "";
    } else {
      buffer += char;
    }
    index += 1;
  }
  push(buffer);
  return lines
    .map((line) => {
      const body = line.trim();
      if (!body.endsWith(";") || body.includes("{")) return line;
      const split = body.indexOf(":");
      if (split === -1) return line;
      const indent = line.match(/^\s*/)?.[0] ?? "";
      return `${indent}${body.slice(0, split).trim()}: ${body.slice(split + 1, -1).trim()};`;
    })
    .join("\n");
}

/** Formats the file open in one editor. Invalid JSON is returned unchanged. */
export function prettifyFile(tab: FileTab, source: string): string {
  if (tab === "tpl") return formatMarkup(source);
  if (tab === "css") return formatStylesheet(source);
  try {
    return JSON.stringify(JSON.parse(source), null, 2);
  } catch {
    return source;
  }
}

export function draftFromFiles(files: TemplateFiles): DraftFiles {
  return {
    tpl: formatMarkup(files.template),
    css: formatStylesheet(files.stylesheet),
    cs: JSON.stringify({ credentialSubject: files.credentialSubject }, null, 2),
    ctx: JSON.stringify(files.context, null, 2),
  };
}

function lineOf(text: string, index: number): number {
  return text.slice(0, Math.max(0, index)).split("\n").length;
}

const BINDING_ATTRIBUTE = /^data-field(?:-src)?$/i;

function dataFields(text: string): Array<{ name: string; index: number }> {
  const found: Array<{ name: string; index: number }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("<", cursor);
    if (start < 0) break;
    const skipped = skipNonTag(text, start);
    if (skipped >= 0) {
      cursor = skipped;
      continue;
    }
    cursor = bindingsInTag(text, start, found);
  }
  return found;
}

/** Comments and anything that is not an opening tag. Text and values such as title="data-field='ghost'" are not tags. */
function skipNonTag(text: string, start: number): number {
  if (text.startsWith("<!--", start)) {
    const end = text.indexOf("-->", start + 4);
    return end < 0 ? text.length : end + 3;
  }
  return /[A-Za-z]/.test(text[start + 1] || "") ? -1 : start + 1;
}

function skipSpace(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

function readAttrName(text: string, index: number): number {
  let i = index;
  while (
    i < text.length &&
    !/\s/.test(text[i]) &&
    text[i] !== "=" &&
    text[i] !== "/" &&
    text[i] !== ">" &&
    text[i] !== '"' &&
    text[i] !== "'"
  ) {
    i += 1;
  }
  return i;
}

function readUnquoted(text: string, index: number): number {
  let i = index;
  while (i < text.length && !/\s/.test(text[i]) && text[i] !== ">") i += 1;
  return i;
}

/** One attribute, or the end of the tag. `index` on a binding is the attribute name, for lineOf. */
function readTagAttribute(
  text: string,
  index: number,
  found: Array<{ name: string; index: number }>
): { next: number; done: boolean } {
  const i = skipSpace(text, index);
  if (i >= text.length || text[i] === ">") return { next: Math.min(text.length, i + 1), done: true };
  if (text[i] === "/") {
    const close = text.indexOf(">", i);
    return { next: close < 0 ? text.length : close + 1, done: true };
  }
  const nameEnd = readAttrName(text, i);
  if (nameEnd === i) return { next: i + 1, done: false };
  const attr = text.slice(i, nameEnd);
  let cursor = skipSpace(text, nameEnd);
  if (text[cursor] !== "=") return { next: cursor, done: false };
  cursor = skipSpace(text, cursor + 1);
  const quote = text[cursor];
  if (quote !== '"' && quote !== "'") return { next: readUnquoted(text, cursor), done: false };
  const end = text.indexOf(quote, cursor + 1);
  if (end < 0) return { next: text.length, done: true };
  if (BINDING_ATTRIBUTE.test(attr)) found.push({ name: text.slice(cursor + 1, end), index: i });
  return { next: end + 1, done: false };
}

/** Quoted data-field and data-field-src attributes on the opening tag at `start`. */
function bindingsInTag(text: string, start: number, found: Array<{ name: string; index: number }>): number {
  let i = start + 1;
  while (i < text.length && /[A-Za-z0-9:_-]/.test(text[i])) i += 1;
  while (i < text.length) {
    const step = readTagAttribute(text, i, found);
    i = step.next;
    if (step.done) return i;
  }
  return i;
}

/** javascript: and vbscript: are never links. data: is blocked except data:image/, which signatures use. */
function isUnsafeUrl(value: string): boolean {
  // A raw C0 control or DEL can hide the scheme (java\tscript:, data\t:text/html). Reject those before the scheme check.
  if (/[\u0000-\u001F\u007F]/.test(value)) return true;
  const normalized = value.trim().toLowerCase();
  if (normalized.startsWith("javascript:") || normalized.startsWith("vbscript:")) return true;
  return normalized.startsWith("data:") && !normalized.startsWith("data:image/");
}

function rejectsAttribute(attr: Attr): boolean {
  const name = attr.name.toLowerCase();
  const local = attr.localName.toLowerCase();
  if (name.startsWith("on") || local.startsWith("on")) return true;
  if (!isUnsafeUrl(attr.value)) return false;
  if (name === "xlink:href" || (local === "href" && attr.namespaceURI === XLINK_NAMESPACE)) return true;
  return URL_ATTRIBUTES.has(name) || URL_ATTRIBUTES.has(local);
}

function markupIssue(text: string, needle: string): FileIssue {
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  return {
    tab: "tpl",
    line: index >= 0 ? lineOf(text, index) : null,
    message: UNSAFE_TEMPLATE,
  };
}

/** Parsed markup, so slash-separated attributes and decoded entities are visible. */
function bannedMarkup(text: string): FileIssue[] {
  const issues: FileIssue[] = [];
  const doc = new DOMParser().parseFromString(text, "text/html");
  doc.querySelectorAll("*").forEach((element) => {
    const tag = element.tagName.toLowerCase();
    if (BANNED_TAGS.has(tag)) issues.push(markupIssue(text, `<${tag}`));
    Array.from(element.attributes).forEach((attr) => {
      if (rejectsAttribute(attr)) issues.push(markupIssue(text, attr.localName));
    });
  });
  return issues;
}

function checkHtml(text: string): FileIssue[] {
  const issues: FileIssue[] = bannedMarkup(text);
  dataFields(text).forEach((field) => {
    if (!NAME_RULE.test(field.name)) {
      issues.push({
        tab: "tpl",
        line: lineOf(text, field.index),
        message: `data-field="${field.name}" must start with a letter and use only letters, numbers and underscores.`,
      });
    }
  });

  const tagPattern = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?>/g;
  const stack: Array<{ name: string; line: number }> = [];
  let tag: RegExpExecArray | null;
  while ((tag = tagPattern.exec(text))) {
    const raw = tag[0];
    const name = tag[1].toLowerCase();
    if (raw.endsWith("/>") || VOID_TAGS.has(name)) continue;
    if (raw.startsWith("</")) {
      const at = stack.map((item) => item.name).lastIndexOf(name);
      if (at < 0) {
        issues.push({ tab: "tpl", line: lineOf(text, tag.index), message: `</${name}> has no matching opening tag.` });
      } else {
        stack
          .splice(at)
          .slice(1)
          .forEach((open) => {
            issues.push({ tab: "tpl", line: open.line, message: `<${open.name}> is never closed.` });
          });
      }
      continue;
    }
    stack.push({ name, line: lineOf(text, tag.index) });
  }
  stack.forEach((open) => issues.push({ tab: "tpl", line: open.line, message: `<${open.name}> is never closed.` }));
  return issues;
}

const CSS_IMAGE_ISSUE =
  'Only a pasted data:image is allowed in url(). An address such as https:// is not. Use background-image: url("data:image/png;base64,...").';

/** These functions load a quoted address without url(). */
const STRING_URL_FUNCTIONS = new Set(["image", "image-set", "-webkit-image-set", "cross-fade", "-webkit-cross-fade"]);

function isCssWhitespace(char: string | undefined): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";
}

function isCssNewline(text: string, index: number): boolean {
  const char = text[index];
  return char === "\n" || char === "\r" || char === "\f";
}

/** One CSS escape at a backslash. A following newline is a line continuation and is kept in the raw string. */
function skipCssEscape(text: string, index: number): number {
  if (!isCssNewline(text, index + 1)) return index + 1 < text.length ? 2 : 1;
  return text[index + 1] === "\r" && text[index + 2] === "\n" ? 3 : 2;
}

function hasUnescapedCssNewline(value: string): boolean {
  let index = 0;
  while (index < value.length) {
    if (value[index] === "\\") {
      index += skipCssEscape(value, index);
      continue;
    }
    if (isCssNewline(value, index)) return true;
    index += 1;
  }
  return false;
}

function isCssNameStart(char: string | undefined): boolean {
  return Boolean(char && /[A-Za-z_\u0080-\uFFFF]/.test(char));
}

function isCssNameChar(char: string | undefined): boolean {
  return Boolean(char && /[A-Za-z0-9_\u0080-\uFFFF-]/.test(char));
}

function isValidCssEscape(text: string, index: number): boolean {
  return text[index] === "\\" && index + 1 < text.length && !isCssNewline(text, index + 1);
}

/** One CSS escape at the backslash. A following newline is a line continuation and adds no character. */
function readCssEscape(text: string, start: number): { char: string; end: number } {
  let index = start + 1;
  if (index >= text.length) return { char: "", end: text.length };
  if (isCssNewline(text, index)) {
    index += text[index] === "\r" && text[index + 1] === "\n" ? 2 : 1;
    return { char: "", end: index };
  }
  if (/[0-9a-fA-F]/.test(text[index])) {
    let hex = "";
    while (hex.length < 6 && index < text.length && /[0-9a-fA-F]/.test(text[index])) {
      hex += text[index];
      index += 1;
    }
    if (isCssWhitespace(text[index])) index += text[index] === "\r" && text[index + 1] === "\n" ? 2 : 1;
    const code = Number.parseInt(hex, 16);
    const char =
      code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\uFFFD" : String.fromCodePoint(code);
    return { char, end: index };
  }
  const code = text.codePointAt(index) ?? 0;
  const char = String.fromCodePoint(code);
  return { char, end: index + char.length };
}

function decodeCssEscapes(value: string): string {
  let decoded = "";
  let index = 0;
  while (index < value.length) {
    if (value[index] === "\\" && index + 1 < value.length) {
      const escaped = readCssEscape(value, index);
      decoded += escaped.char;
      index = escaped.end > index ? escaped.end : index + 1;
      continue;
    }
    decoded += value[index];
    index += 1;
  }
  return decoded;
}

function allowedCssImage(value: string): boolean {
  if (hasUnescapedCssNewline(value)) return false;
  return SAFE_CSS_IMAGE.test(decodeCssEscapes(value).replace(/\s+/g, ""));
}

function skipCssGap(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
  return cursor;
}

function startsCssIdent(text: string, index: number): boolean {
  const char = text[index];
  if (char === "\\") return isValidCssEscape(text, index);
  if (char === "-") {
    const next = text[index + 1];
    if (next === "-") return true;
    if (next === "\\") return isValidCssEscape(text, index + 1);
    return isCssNameStart(next);
  }
  return isCssNameStart(char);
}

function readCssIdent(text: string, start: number): { name: string; end: number } {
  let index = start;
  let name = "";
  if (text[index] === "-") {
    name = "-";
    index += 1;
  }
  while (index < text.length) {
    if (isValidCssEscape(text, index)) {
      const escaped = readCssEscape(text, index);
      if (escaped.end <= index) break;
      name += escaped.char;
      index = escaped.end;
      continue;
    }
    if (!isCssNameChar(text[index])) break;
    name += text[index];
    index += 1;
  }
  if (index === start) return { name: text[start] || "", end: Math.min(text.length, start + 1) };
  return { name, end: index };
}

function cssImageIssue(text: string, index: number): FileIssue {
  return { tab: "css", line: lineOf(text, index), message: CSS_IMAGE_ISSUE };
}

function checkCss(text: string): FileIssue[] {
  const issues: FileIssue[] = [];
  const imported = text.search(/@import/i);
  if (imported >= 0) {
    issues.push({
      tab: "css",
      line: lineOf(text, imported),
      message: "@import is not allowed. Put the rules in this file.",
    });
  }
  const stack: string[] = [];
  let index = 0;
  while (index < text.length) {
    const start = index;
    const char = text[index];
    if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      index = end < 0 ? text.length : end + 2;
    } else if (char === '"' || char === "'") {
      const parsed = cssStringAt(text, index);
      const parent = stack[stack.length - 1];
      if (parent && STRING_URL_FUNCTIONS.has(parent) && !allowedCssImage(parsed.value)) {
        issues.push(cssImageIssue(text, index));
      }
      index = parsed.end;
    } else if (char === "@" && startsCssIdent(text, index + 1)) {
      const ident = readCssIdent(text, index + 1);
      if (ident.name.toLowerCase() === "import" && text.slice(index + 1, ident.end).includes("\\")) {
        issues.push({
          tab: "css",
          line: lineOf(text, index),
          message: "@import is not allowed. Put the rules in this file.",
        });
      }
      index = ident.end;
    } else if (char === ";" || char === "{" || char === "}") {
      stack.length = 0;
      index += 1;
    } else if (char === ")") {
      stack.pop();
      index += 1;
    } else if (startsCssIdent(text, index)) {
      const ident = readCssIdent(text, index);
      const open = skipCssGap(text, ident.end);
      if (text[open] === "(") {
        const name = ident.name.toLowerCase();
        if (name === "url") {
          const parsed = cssUrlAt(text, index);
          if (parsed && allowedCssImage(parsed.value)) {
            index = Math.max(open + 1, parsed.end);
          } else {
            issues.push(cssImageIssue(text, index));
            stack.push("");
            index = open + 1;
          }
        } else {
          stack.push(STRING_URL_FUNCTIONS.has(name) ? name : "");
          index = open + 1;
        }
      } else {
        index = ident.end;
      }
    } else if (char === "(") {
      stack.push("");
      index += 1;
    } else {
      index += 1;
    }
    if (index <= start) index = start + 1;
  }
  const markup = text.search(/</);
  if (markup >= 0) {
    issues.push({
      tab: "css",
      line: lineOf(text, markup),
      message: "The stylesheet cannot contain markup.",
    });
  }
  return issues;
}

type Subject = Record<string, { key: string; value: string }>;

function subjectFrom(text: string): { subject: Subject | null; issues: FileIssue[] } {
  try {
    const value = JSON.parse(text) as unknown;
    const raw =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as { credentialSubject?: unknown }).credentialSubject
        : undefined;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        subject: null,
        issues: [{ tab: "cs", line: 1, message: 'The file must be one object holding "credentialSubject": { … }.' }],
      };
    }
    const issues: FileIssue[] = [];
    const subject: Subject = {};
    Object.entries(raw).forEach(([name, item]) => {
      if (!NAME_RULE.test(name)) {
        issues.push({
          tab: "cs",
          line: null,
          message: `"${name}" must start with a letter and use only letters, numbers and underscores.`,
        });
        return;
      }
      const record = item as { key?: unknown; value?: unknown };
      if (!record || typeof record !== "object" || typeof record.key !== "string" || !record.key.trim()) {
        issues.push({ tab: "cs", line: null, message: `"${name}" needs an object with "key" and "value".` });
        return;
      }
      if (typeof record.value !== "string") {
        issues.push({ tab: "cs", line: null, message: `"${name}" needs the document text in "value".` });
        return;
      }
      subject[name] = { key: record.key, value: record.value };
    });
    return { subject, issues };
  } catch {
    return {
      subject: null,
      issues: [{ tab: "cs", line: 1, message: "This is not valid JSON. Check for a missing comma, quote or bracket." }],
    };
  }
}

export function checkDraft(draft: DraftFiles): FileIssue[] {
  const html = checkHtml(draft.tpl);
  const css = checkCss(draft.css);
  const subject = subjectFrom(draft.cs);
  const issues = [...html, ...css, ...subject.issues];
  try {
    const value = JSON.parse(draft.ctx) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value) || !("@context" in value)) {
      issues.push({ tab: "ctx", line: 1, message: 'The file must be one object holding "@context".' });
    }
  } catch {
    issues.push({
      tab: "ctx",
      line: 1,
      message: "This is not valid JSON. Check for a missing comma, quote or bracket.",
    });
  }

  if (subject.subject) {
    dataFields(draft.tpl).forEach((field) => {
      if (!NAME_RULE.test(field.name)) return;
      if (!Object.prototype.hasOwnProperty.call(subject.subject, field.name)) {
        issues.push({
          tab: "tpl",
          line: lineOf(draft.tpl, field.index),
          message: `data-field="${field.name}" is not in the credentialSubject.`,
        });
      }
      if (!draft.ctx.includes(`"${field.name}"`) && !draft.ctx.includes(field.name)) {
        issues.push({
          tab: "tpl",
          line: lineOf(draft.tpl, field.index),
          message: `data-field="${field.name}": ${field.name} is not defined in the @context.`,
        });
      }
    });
  }
  const order: Record<FileTab, number> = { tpl: 0, css: 1, cs: 2, ctx: 3 };
  return issues.sort((a, b) => order[a.tab] - order[b.tab] || (a.line || 0) - (b.line || 0));
}

type ContextTerm = { "@id"?: string; "@type"?: string };

function uniqueNames(names: string[]): string[] {
  return names.filter((name, index) => name.length > 0 && names.indexOf(name) === index);
}

/** One name replaced by one other name. An invalid new name is not a rename. */
function singleSwap(before: string[], after: string[]): [string, string] | "invalid" | null {
  const removed = before.filter((name) => !after.includes(name));
  const added = after.filter((name) => !before.includes(name));
  if (removed.length !== 1 || added.length !== 1) return null;
  if (!NAME_RULE.test(added[0]) || before.includes(added[0])) return "invalid";
  return [removed[0], added[0]];
}

function replaceDataField(html: string, from: string, to: string): string {
  const name = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // `i` applies to the attribute name only. The captured value is compared exactly, so Name and name stay distinct.
  const pattern = new RegExp(
    `(^|[^A-Za-z0-9_:-])(data-field(?:-src)?)(?![A-Za-z0-9_:-])(\\s*=\\s*)(["'])(${name})\\4`,
    "gi"
  );
  return html.replace(pattern, (match, before, attr, equals, quote, value) =>
    value === from ? `${before}${attr}${equals}${quote}${to}${quote}` : match
  );
}

function readTerms(text: string): Record<string, ContextTerm> | null {
  try {
    const value = JSON.parse(text) as { "@context"?: { Document?: { "@context"?: unknown } } };
    const terms = value["@context"]?.Document?.["@context"];
    if (!terms || typeof terms !== "object" || Array.isArray(terms)) return null;
    return { ...(terms as Record<string, ContextTerm>) };
  } catch {
    return null;
  }
}

function writeTerms(text: string, terms: Record<string, ContextTerm>): string {
  const value = JSON.parse(text) as { "@context": { Document: { "@context": Record<string, ContextTerm> } } };
  value["@context"].Document["@context"] = terms;
  return JSON.stringify(value, null, 2);
}

function renameTerm(terms: Record<string, ContextTerm>, from: string, to: string): Record<string, ContextTerm> | null {
  if (!Object.prototype.hasOwnProperty.call(terms, from) || Object.prototype.hasOwnProperty.call(terms, to))
    return null;
  const next: Record<string, ContextTerm> = {};
  Object.entries(terms).forEach(([name, term]) => {
    if (name !== from) {
      next[name] = term;
      return;
    }
    const id =
      typeof term["@id"] === "string" && term["@id"].endsWith(`:${from}`)
        ? `${term["@id"].slice(0, -from.length)}${to}`
        : term["@id"];
    next[to] = { ...term, "@id": id };
  });
  return next;
}

function withRenamedKey(files: DraftFiles, from: string, to: string, edited: FileTab): DraftFiles {
  const next = { ...files };
  if (edited !== "tpl") next.tpl = replaceDataField(files.tpl, from, to);
  if (edited !== "cs") next.cs = renameSubjectKey(files.cs, from, to);
  if (edited !== "ctx") {
    const terms = readTerms(files.ctx);
    const renamed = terms ? renameTerm(terms, from, to) : null;
    if (renamed) next.ctx = writeTerms(files.ctx, renamed);
  }
  return next;
}

function addField(files: DraftFiles, name: string): DraftFiles {
  const parsed = subjectFrom(files.cs);
  const terms = readTerms(files.ctx);
  const next = { ...files };
  if (parsed.subject && parsed.issues.length === 0 && !parsed.subject[name]) {
    next.cs = JSON.stringify({ credentialSubject: { ...parsed.subject, [name]: { key: name, value: "" } } }, null, 2);
  }
  if (terms && !terms[name]) {
    terms[name] = { "@id": `doc:${name}`, "@type": "xsd:string" };
    next.ctx = writeTerms(files.ctx, terms);
  }
  return next;
}

function removeField(files: DraftFiles, name: string): DraftFiles {
  const parsed = subjectFrom(files.cs);
  const terms = readTerms(files.ctx);
  const next = { ...files };
  if (parsed.subject && parsed.issues.length === 0 && Object.hasOwn(parsed.subject, name)) {
    const subject = { ...parsed.subject };
    delete subject[name];
    next.cs = JSON.stringify({ credentialSubject: subject }, null, 2);
  }
  if (terms && Object.hasOwn(terms, name)) {
    delete terms[name];
    next.ctx = writeTerms(files.ctx, terms);
  }
  return next;
}

function applyNameChange(next: DraftFiles, before: string[], after: string[], edited: FileTab): DraftFiles {
  const swap = singleSwap(before, after);
  if (swap === "invalid" || !swap) {
    if (edited !== "tpl" || swap === "invalid") return next;
    const added = after.filter((name) => NAME_RULE.test(name) && !before.includes(name));
    const removed = before.filter((name) => NAME_RULE.test(name) && !after.includes(name));
    let draft = next;
    added.forEach((name) => {
      draft = addField(draft, name);
    });
    removed.forEach((name) => {
      draft = removeField(draft, name);
    });
    return draft;
  }
  return withRenamedKey(next, swap[0], swap[1], edited);
}

function namesIn(kind: "cs" | "ctx", text: string): string[] | null {
  if (kind === "cs") {
    const subject = subjectFrom(text).subject;
    return subject ? Object.keys(subject) : null;
  }
  const terms = readTerms(text);
  return terms ? Object.keys(terms) : null;
}

/** Origin of a data-field that was cleared or made invalid, keyed by the draft that still shows that slot. */
const pendingFieldOrigins = new WeakMap<DraftFiles, string[]>();

function pendingOrigins(draft: DraftFiles): string[] {
  return pendingFieldOrigins.get(draft) ?? [];
}

function rememberPendingFields(draft: DraftFiles, origins: string[]): DraftFiles {
  if (origins.some((origin) => origin.length > 0)) pendingFieldOrigins.set(draft, origins);
  return draft;
}

/** A cleared slot follows its credential-subject key when that key is renamed. A value edit leaves the origin. */
function originsAfterSubjectRename(
  previous: DraftFiles,
  renamed: DraftFiles,
  before: string[],
  after: string[],
  carried: string[]
): string[] {
  const swap = singleSwap(before, after);
  if (!swap || swap === "invalid") return carried;
  const [from, to] = swap;
  const had = subjectFrom(previous.cs).subject;
  const has = subjectFrom(renamed.cs).subject;
  if (!had || !has || !Object.hasOwn(had, from) || Object.hasOwn(had, to)) return carried;
  if (!Object.hasOwn(has, to) || Object.hasOwn(has, from)) return carried;
  // A live slot still has this key. Forget the cleared slot's copy so naming it starts a new
  // entry, and keep any other pending origin.
  if (dataFields(previous.tpl).some((field) => field.name === from)) {
    return carried.map((origin) => (origin === from ? "" : origin));
  }
  return carried.map((origin) => (origin === from ? to : origin));
}

function subjectHasKey(text: string, name: string): boolean {
  const subject = subjectFrom(text).subject;
  return Boolean(subject && Object.prototype.hasOwnProperty.call(subject, name));
}

/** A blank name is not an identity. Only a real field name can match another slot by text. */
function sameStableName(left: string, right: string): boolean {
  return left === right && NAME_RULE.test(left);
}

/** Equal length keeps each slot. Otherwise a single inserted or deleted span keeps the other slots. */
function alignedSources(beforeHtml: string, afterHtml: string): Array<number | null> {
  const before = dataFields(beforeHtml).map((field) => field.name);
  const after = dataFields(afterHtml).map((field) => field.name);
  if (before.length === after.length) return after.map((_, index) => index);
  const byEdit = sourcesFromEdit(beforeHtml, afterHtml);
  return byEdit ?? alignedByNames(before, after);
}

/**
 * Offsets where `longer` is `shorter` plus one contiguous insert.
 * Those offsets are the inclusive interval from the common-suffix boundary
 * through the common prefix. Every offset is kept so a later check can see
 * that two placements disagree.
 */
function insertionPoints(shorter: string, longer: string): number[] {
  const extra = longer.length - shorter.length;
  if (extra <= 0) return [];
  let prefix = 0;
  while (prefix < shorter.length && shorter[prefix] === longer[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < shorter.length && shorter[shorter.length - 1 - suffix] === longer[longer.length - 1 - suffix]) {
    suffix += 1;
  }
  const start = Math.max(0, shorter.length - suffix);
  const end = Math.min(shorter.length, prefix);
  if (start > end) return [];
  const points: number[] = [];
  for (let at = start; at <= end; at += 1) points.push(at);
  return points;
}

function agreedSources(candidates: Array<Array<number | null> | null>): Array<number | null> | null {
  const usable = candidates.filter((sources): sources is Array<number | null> => sources !== null);
  if (usable.length === 0) return null;
  const first = JSON.stringify(usable[0]);
  return usable.every((sources) => JSON.stringify(sources) === first) ? usable[0] : null;
}

function sourcesFromEdit(beforeHtml: string, afterHtml: string): Array<number | null> | null {
  if (afterHtml.length > beforeHtml.length) {
    return agreedSources(
      insertionPoints(beforeHtml, afterHtml).map((at) => sourcesAfterInsertion(beforeHtml, afterHtml, at))
    );
  }
  if (beforeHtml.length > afterHtml.length) {
    return agreedSources(
      insertionPoints(afterHtml, beforeHtml).map((at) => sourcesAfterDeletion(beforeHtml, afterHtml, at))
    );
  }
  return null;
}

function sourcesAfterInsertion(beforeHtml: string, afterHtml: string, at: number): Array<number | null> | null {
  const extra = afterHtml.length - beforeHtml.length;
  const beforeCount = dataFields(beforeHtml).length;
  const sources: Array<number | null> = [];
  let from = 0;
  const inserted = dataFields(afterHtml).some((field) => {
    if (field.index >= at && field.index < at + extra) {
      sources.push(null);
      return false;
    }
    if (from >= beforeCount) return true;
    sources.push(from);
    from += 1;
    return false;
  });
  return !inserted && from === beforeCount ? sources : null;
}

function sourcesAfterDeletion(beforeHtml: string, afterHtml: string, at: number): Array<number | null> | null {
  const removed = beforeHtml.length - afterHtml.length;
  const sources: Array<number | null> = [];
  dataFields(beforeHtml).forEach((field, index) => {
    if (field.index >= at && field.index < at + removed) return;
    sources.push(index);
  });
  return sources.length === dataFields(afterHtml).length ? sources : null;
}

/** Fallback when the edit is not one contiguous insert or delete. Blank names do not match each other. */
function alignedByNames(before: string[], after: string[]): Array<number | null> {
  const scores: number[][] = Array.from({ length: before.length + 1 }, () => Array(after.length + 1).fill(0));
  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      scores[row][column] = sameStableName(before[row], after[column])
        ? scores[row + 1][column + 1] + 1
        : Math.max(scores[row + 1][column], scores[row][column + 1]);
    }
  }
  const sources: Array<number | null> = Array(after.length).fill(null);
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    if (sameStableName(before[row], after[column])) {
      sources[column] = row;
      row += 1;
      column += 1;
    } else if (scores[row + 1][column] >= scores[row][column + 1]) row += 1;
    else column += 1;
  }
  return sources;
}

function originsAfter(beforeHtml: string, afterHtml: string, prior: string[]): string[] {
  const before = dataFields(beforeHtml).map((field) => field.name);
  const after = dataFields(afterHtml).map((field) => field.name);
  return alignedSources(beforeHtml, afterHtml).map((from, index) => {
    if (from === null) return "";
    const carried = prior[from] || "";
    if (carried && !NAME_RULE.test(after[index])) return carried;
    if (!carried && NAME_RULE.test(before[from]) && !NAME_RULE.test(after[index])) return before[from];
    return "";
  });
}

/**
 * Typing an empty or invalid data-field is not a rename or a removal.
 * A cleared slot keeps its own credentialSubject entry. A new blank slot does not take one.
 */
function syncPendingTemplateName(previous: DraftFiles, next: DraftFiles): DraftFiles | null {
  const before = dataFields(previous.tpl).map((field) => field.name);
  const after = dataFields(next.tpl).map((field) => field.name);
  if (before.length !== after.length) return null;
  const changed = before.flatMap((name, index) => (name !== after[index] ? [index] : []));
  if (changed.length === 0) return null;
  const pending = changed.filter((index) => !NAME_RULE.test(before[index]) || !NAME_RULE.test(after[index]));
  if (pending.length === 0 || pending.length !== changed.length) return null;
  const prior = pendingOrigins(previous);
  const origins = originsAfter(previous.tpl, next.tpl, prior);
  const becomingValid = pending.filter((index) => NAME_RULE.test(after[index]));
  if (becomingValid.length === 0) return rememberPendingFields(next, origins);
  if (becomingValid.length > 1) return null;
  const index = becomingValid[0];
  const toName = after[index];
  const source = prior[index] || "";
  if (!source || source === toName) return rememberPendingFields(source ? next : addField(next, toName), origins);
  if (!subjectHasKey(next.cs, source)) return rememberPendingFields(addField(next, toName), origins);
  return rememberPendingFields(withRenamedKey(next, source, toName, "tpl"), origins);
}

/** Keeps a field rename, addition, or removal in step across the HTML template, credentialSubject and @context. */
export function syncRename(previous: DraftFiles, next: DraftFiles, edited: FileTab): DraftFiles {
  if (edited === "css") return rememberPendingFields(next, pendingOrigins(previous));
  if (edited === "tpl") {
    const pending = syncPendingTemplateName(previous, next);
    if (pending) return pending;
    const before = dataFields(previous.tpl).map((field) => field.name);
    const after = dataFields(next.tpl).map((field) => field.name);
    return rememberPendingFields(
      applyNameChange(next, uniqueNames(before), uniqueNames(after), "tpl"),
      originsAfter(previous.tpl, next.tpl, pendingOrigins(previous))
    );
  }
  const kind = edited === "cs" ? "cs" : "ctx";
  const before = namesIn(kind, previous[kind]);
  const after = namesIn(kind, next[kind]);
  const carried = pendingOrigins(previous);
  // A subject or context edit does not add a template slot. Unparsable JSON and a
  // value edit keep each pending origin. A rename that moves the credential-subject
  // key moves that slot's origin with it, so a later template edit targets the
  // renamed entry. A new blank slot stays without an origin.
  if (!before || !after) return rememberPendingFields(next, carried);
  const renamed = applyNameChange(next, before, after, edited);
  return rememberPendingFields(renamed, originsAfterSubjectRename(previous, renamed, before, after, carried));
}

function renameSubjectKey(text: string, from: string, to: string): string {
  const parsed = subjectFrom(text);
  if (!parsed.subject || !Object.prototype.hasOwnProperty.call(parsed.subject, from) || to in parsed.subject)
    return text;
  const subject: Subject = {};
  Object.entries(parsed.subject).forEach(([name, entry]) => {
    subject[name === from ? to : name] = entry;
  });
  return JSON.stringify({ credentialSubject: subject }, null, 2);
}

/**
 * Points an `<img data-field>` at `data-field-src` so `renderInlineHtmlTemplate` sets its `src`.
 * Text bindings stay on `data-field`. The editor draft is left unchanged; preview and download both use this.
 */
function htmlForInlinePreview(html: string): string {
  const wrapped = new DOMParser().parseFromString(`<div id="tt-root">${html}</div>`, "text/html");
  const root = wrapped.getElementById("tt-root");
  if (!root) return html;
  root.querySelectorAll("img[data-field]").forEach((img) => {
    if (img.hasAttribute("data-field-src")) return;
    img.setAttribute("data-field-src", img.getAttribute("data-field") || "");
    img.removeAttribute("data-field");
  });
  return root.innerHTML;
}

/** The document `renderInlineHtmlTemplate` renders. `parsed` is false while credentialSubject JSON is incomplete. */
export function inlinePreviewDocument(
  draft: DraftFiles,
  templateName: string
): { parsed: boolean; document: Record<string, unknown> } {
  const parsed = subjectFrom(draft.cs);
  const credentialSubject: Record<string, string> = {};
  if (parsed.subject) {
    Object.entries(parsed.subject).forEach(([name, entry]) => {
      credentialSubject[name] = entry.value;
    });
  }
  return {
    parsed: parsed.subject !== null,
    document: {
      credentialSubject,
      renderMethod: {
        type: "INLINE_HTML_TEMPLATE",
        template: {
          templateName: templateName || "document",
          html: htmlForInlinePreview(draft.tpl),
          css: draft.css,
        },
      },
    },
  };
}

export function clearedSubject(text: string): string {
  const parsed = subjectFrom(text);
  const subject: Subject = {};
  Object.entries(parsed.subject || {}).forEach(([name, entry]) => {
    subject[name] = { key: entry.key, value: "" };
  });
  return JSON.stringify({ credentialSubject: subject }, null, 2);
}

function crc32(data: Uint8Array): number {
  let crc = ~0;
  for (let i = 0; i < data.length; i += 1) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function zipStore(files: Array<{ name: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  files.forEach((file) => {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.length, true);
    local.setUint32(22, file.data.length, true);
    local.setUint16(26, name.length, true);
    const localBytes = new Uint8Array(local.buffer);
    locals.push(localBytes, name, file.data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, day, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.data.length, true);
    entry.setUint32(24, file.data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += localBytes.length + name.length + file.data.length;
  });
  const centralSize = central.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...central, new Uint8Array(end.buffer)].map((part) => part.slice());
  return new Blob(parts, { type: "application/zip" });
}

/** The four files a download contains. HTML image bindings are rewritten the same way as the preview. */
export function templateArchive(documentType: string, draft: DraftFiles): Array<{ name: string; data: Uint8Array }> {
  const slug = /^[a-z0-9-]{1,40}$/.test(documentType) ? documentType : "document";
  const encoder = new TextEncoder();
  return [
    { name: `${slug}.template.html`, data: encoder.encode(htmlForInlinePreview(draft.tpl)) },
    { name: `${slug}.template.css`, data: encoder.encode(draft.css) },
    { name: "credentialSubject.json", data: encoder.encode(clearedSubject(draft.cs)) },
    { name: "context.json", data: encoder.encode(draft.ctx) },
  ];
}

/** The zip Download files saves. Stored, not deflated, so the four files can be read back. */
export function templateZip(documentType: string, draft: DraftFiles): Blob {
  return zipStore(templateArchive(documentType, draft));
}

export function downloadZip(documentType: string, draft: DraftFiles): void {
  const files = templateArchive(documentType, draft);
  const slug = files[0]?.name.replace(/\.template\.html$/, "") || "document";
  const blob = zipStore(files);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug}-template.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
