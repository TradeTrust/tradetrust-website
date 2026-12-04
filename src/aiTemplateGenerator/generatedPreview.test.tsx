import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { TemplateFiles } from "./generate";
import { ReviewStep } from "./ReviewStep";
import {
  checkDraft,
  clearedSubject,
  downloadZip,
  draftFromFiles,
  formatMarkup,
  formatStylesheet,
  prettifyFile,
  syncRename,
} from "./templateFiles";

const files: TemplateFiles = {
  documentType: "certificate-of-origin",
  template: [
    "<h1>Certificate of Origin</h1>",
    "<p>Form for China-Australia Free Trade Agreement</p>",
    '<h2>Exporter</h2><span data-field="exporterName"></span>',
    '<h2>Importer</h2><span data-field="importerName"></span>',
  ].join(""),
  stylesheet: ".page{color:#424448}",
  credentialSubject: {
    exporterName: { key: "Name", value: "Treasury Wine Estates" },
    importerName: { key: "Name", value: "East Meets West Fine Wines" },
  },
  context: {
    "@context": {
      exporterName: "https://example.test/exporterName",
      importerName: "https://example.test/importerName",
    },
  },
  fields: [
    { id: "exporterName", label: "Name", name: "exporterName", group: "Exporter", type: "string" },
    { id: "importerName", label: "Name", name: "importerName", group: "Importer", type: "string" },
  ],
  attemptsRemaining: 2,
};

describe("checkDraft markup validation", () => {
  const draft = (tpl: string) => ({
    tpl,
    css: ".page{color:#424448}",
    cs: JSON.stringify({ credentialSubject: {} }),
    ctx: JSON.stringify({ "@context": {} }),
  });
  const markupErrors = (tpl: string) =>
    checkDraft(draft(tpl)).filter((issue) => issue.tab === "tpl" && issue.message.includes("event handlers"));

  it("allows a pasted seal or background and rejects an external stylesheet url", () => {
    const image = "data:image/png;base64,iVBORw0KGgo=";
    const withSeal = checkDraft({
      ...draft("<p></p>"),
      css: `.page { background-image: url("${image}"); }`,
    });
    expect(withSeal.filter((issue) => issue.tab === "css")).toEqual([]);
    const remote = checkDraft({
      ...draft("<p></p>"),
      css: '.page { background-image: url("https://example.com/seal.png"); }',
    });
    expect(remote.some((issue) => issue.tab === "css" && issue.message.includes("data:image"))).toBe(true);
  });

  it("ignores url() in comments and strings without skipping a later active url", () => {
    const image = "data:image/png;base64,iVBORw0KGgo=";
    const css = [
      "/* url(https://example.com/comment.png) */",
      '.label { content: "a; url(https://example.com/string.png)"; }',
      `.page { background-image: url("${image}"); }`,
      `.quote { background-image: url('${image}'); }`,
      `.plain { background-image: url(${image}); }`,
      '.wrapped { background-image: url("data:image/png;base64,iVBOR',
      'w0KGgo="); }',
      `.skip { background: url("${image}" url(https://example.com/skip.png)); }`,
      `.bound { background: url("${image}"; background: url(https://example.com/bound.png)); }`,
      '.open { background: url("data:image/png;base64,aaaa" }',
      ".later { background: url(https://example.com/later.png); }",
    ].join("\n");
    const issues = checkDraft({
      ...draft("<p></p>"),
      css,
    }).filter((issue) => issue.tab === "css" && issue.message.includes("data:image"));
    expect(issues.map((issue) => issue.line)).toEqual([6, 8, 9, 11]);
  });

  it("rejects escaped resource names and image-set addresses, and keeps pasted images, colors and gradients", () => {
    const image = "data:image/png;base64,iVBORw0KGgo=";
    const cssIssues = (css: string) => checkDraft({ ...draft("<p></p>"), css }).filter((issue) => issue.tab === "css");
    const allowed = [
      `.page { color: rgb(0, 0, 0); background: linear-gradient(#fff, #000); }`,
      `.page { background: radial-gradient(circle, hsl(0 0% 100%), #000); }`,
      String.raw`.page { color: \72 ed; background: \6c inear-gradient(#fff, #000); }`,
      `.page { background-image: image-set("${image}" 1x type("image/png")); }`,
      `.page { background-image: -webkit-image-set('${image}' 1x); }`,
      `.page { background-image: image("${image}"); }`,
      `.page { background: cross-fade(linear-gradient(#fff, #000), url("${image}")); }`,
      String.raw`.page { background-image: \75 rl("${image}"); }`,
      String.raw`.page { background-image: url("data:image/png;base64,\69 VBORw0KGgo="); }`,
      '.page { background-image: url("data:image/png;base64,iVBOR\\\nw0KGgo="); }',
      '.page { background-image: image-set("data:image/png;base64,iVBOR\\\nw0KGgo=" 1x); }',
    ];
    allowed.forEach((css) => expect(cssIssues(css)).toEqual([]));

    const blocked = [
      String.raw`.page { background-image: \75 rl("https://example.com/seal.png"); }`,
      String.raw`.page { background-image: \55RL("https://example.com/seal.png"); }`,
      `.page { background-image: image-set("https://example.com/seal.png" 1x); }`,
      `.page { background-image: image-set(url("${image}") 1x, "https://example.com/seal.png" 2x); }`,
      String.raw`.page { background-image: \69 mage-set("https://example.com/seal.png" 1x); }`,
      String.raw`.page { background-image: image\2dset("https://example.com/seal.png" 1x); }`,
      `.page { background-image: -webkit-image-set("https://example.com/seal.png" 1x); }`,
      `.page { background-image: image("https://example.com/seal.png"); }`,
      String.raw`.page { background-image: image-set("\68 ttps://example.com/seal.png" 1x); }`,
      `.page { background: cross-fade("https://example.com/seal.png", #fff); }`,
      String.raw`@\69 mport "https://example.com/a.css";`,
      '.page { background-image: url("data:image/png;base64,iVBOR\nw0KGgo="); }',
      '.page { background-image: image-set("data:image/png;base64,iVBOR\nw0KGgo=" 1x); }',
      '.page { background-image: url("https://example.com/sea\\\nl.png"); }',
    ];
    blocked.forEach((css) => {
      const issues = cssIssues(css);
      expect(issues.length).toBeGreaterThan(0);
      expect(issues.some((issue) => issue.message.includes("data:image") || issue.message.includes("@import"))).toBe(
        true
      );
    });
  });

  it("accepts body content, including the text javascript:", () => {
    expect(markupErrors("<h1>Certificate</h1><p>See javascript: only as text.</p>")).toEqual([]);
    expect(markupErrors('<a href="https://example.com/javascript:guide">Guide</a>')).toEqual([]);
    expect(markupErrors('<img src="data:image/png;base64,abc">')).toEqual([]);
  });

  it("rejects banned elements", () => {
    ["script", "iframe", "object", "embed", "link", "style", "form"].forEach((tag) => {
      const html = tag === "link" || tag === "embed" ? `<${tag}>` : `<${tag}></${tag}>`;
      expect(markupErrors(html).length).toBeGreaterThan(0);
    });
  });

  it("rejects event attributes, including slash-separated names", () => {
    expect(markupErrors('<div onclick="alert(1)">x</div>').length).toBeGreaterThan(0);
    expect(markupErrors('<svg onload="alert(1)"></svg>').length).toBeGreaterThan(0);
    expect(markupErrors('<img/src="x"/onerror="alert(1)">').length).toBeGreaterThan(0);
    expect(markupErrors('<img src="x" /onerror="alert(1)">').length).toBeGreaterThan(0);
  });

  it("rejects javascript, vbscript and non-image data urls, including encoded schemes", () => {
    [
      '<a href="javascript:alert(1)">x</a>',
      '<a href="  JaVaScRiPt:alert(1)">x</a>',
      '<a href="&#106;avascript:alert(1)">x</a>',
      '<a href="javascript&#58;alert(1)">x</a>',
      '<img src="&#106;avascript:alert(1)">',
      '<svg><a xlink:href="javascript:alert(1)">x</a></svg>',
      '<div action="javascript:alert(1)"></div>',
      '<button formaction="&#106;avascript:alert(1)">go</button>',
      '<a href="vbscript:msgbox(1)">x</a>',
      '<a href="data:text/html,hello">x</a>',
      '<img src="data:text/html,<script>alert(1)</script>">',
      '<a href="java&#9;script:alert(1)">x</a>',
      '<a href="java&#10;script:alert(1)">x</a>',
      '<a href="java&#13;script:alert(1)">x</a>',
      '<a href="&#1;javascript:alert(1)">x</a>',
      '<a href="java&#127;script:alert(1)">x</a>',
      '<a href="data&#9;:text/html,hello">x</a>',
      '<img src="data&#1;:text/html,hello">',
    ].forEach((html) => {
      expect(markupErrors(html).length).toBeGreaterThan(0);
    });
  });

  it("reads quoted data-field attributes on tags and keeps their line", () => {
    const tpl = [
      "<div title=\"data-field='ghost'\" title=\" data-field='ghost'\">",
      "  <span DATA-FIELD=\"exporterName\" data-field-src='seal'></span>",
      "</div>",
      'data-field="loose"',
      '<!-- <span data-field="commented"></span> -->',
    ].join("\n");
    const bindings = checkDraft(draft(tpl)).filter(
      (issue) => issue.tab === "tpl" && issue.message.includes("is not in the credentialSubject")
    );
    expect(bindings.map((issue) => [issue.line, issue.message])).toEqual([
      [2, 'data-field="exporterName" is not in the credentialSubject.'],
      [2, 'data-field="seal" is not in the credentialSubject.'],
    ]);
  });
});

describe("template file formatting", () => {
  it("breaks a minified template and stylesheet onto indented lines", () => {
    const html = formatMarkup(
      '<div class="page"><h1>Certificate of Origin</h1><span data-field="exporterName"></span></div>'
    );
    expect(html.split("\n")).toEqual([
      '<div class="page">',
      "  <h1>",
      "    Certificate of Origin",
      "  </h1>",
      '  <span data-field="exporterName">',
      "  </span>",
      "</div>",
    ]);
    const css = formatStylesheet(".page{color:#424448;font-size:12px}@media (max-width:640px){.page{padding:8px}}");
    expect(css).toBe(
      [
        ".page {",
        "  color: #424448;",
        "  font-size: 12px;",
        "}",
        "@media (max-width:640px) {",
        "  .page {",
        "    padding: 8px;",
        "  }",
        "}",
      ].join("\n")
    );
    expect(prettifyFile("cs", '{"credentialSubject":{"name":{"key":"Name","value":"Ada"}}}')).toBe(
      '{\n  "credentialSubject": {\n    "name": {\n      "key": "Name",\n      "value": "Ada"\n    }\n  }\n}'
    );
    expect(prettifyFile("ctx", "{")).toBe("{");
    expect(formatStylesheet('.page{background-image:url("data:image/png;base64,abc");color:red}')).toBe(
      [".page {", '  background-image: url("data:image/png;base64,abc");', "  color: red;", "}"].join("\n")
    );
  });
});

function templateSrcdoc(): string {
  const frame = document.querySelector("iframe[title='Document']");
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("template preview is missing");
  return frame.srcdoc;
}

describe("generated preview", () => {
  it("shows an uploaded pdf without a sandbox so Chrome can render it", () => {
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => "blob:upload-preview");
    URL.revokeObjectURL = jest.fn();
    let rendered: ReturnType<typeof render> | undefined;
    try {
      const upload = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "certificate.pdf", {
        type: "image/png",
      });
      rendered = render(
        <ReviewStep files={files} upload={upload} onDownload={() => undefined} onReviewChange={() => undefined} />
      );
      fireEvent.click(screen.getByRole("tab", { name: "Your uploaded file" }));
      const frame = document.querySelector("iframe[title='Your uploaded file']");
      if (!(frame instanceof HTMLIFrameElement)) throw new Error("uploaded file preview is missing");
      expect(frame.hasAttribute("sandbox")).toBe(false);
      expect(frame.getAttribute("src")).toBe("blob:upload-preview");
      expect(document.querySelector("img")).toBeNull();
      const preview = (URL.createObjectURL as jest.Mock).mock.calls[0][0] as Blob;
      expect(preview.type).toBe("application/pdf");
    } finally {
      rendered?.unmount();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    }
  });

  it("shows an uploaded png or jpeg in an image preview", () => {
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => "blob:upload-preview");
    URL.revokeObjectURL = jest.fn();
    let rendered: ReturnType<typeof render> | undefined;
    try {
      const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "scan.png", {
        type: "application/octet-stream",
      });
      rendered = render(
        <ReviewStep files={files} upload={png} onDownload={() => undefined} onReviewChange={() => undefined} />
      );
      fireEvent.click(screen.getByRole("tab", { name: "Your uploaded file" }));
      expect(document.querySelector("img[alt='scan.png']")).toBeTruthy();
      expect(document.querySelector("iframe[title='Your uploaded file']")).toBeNull();
      expect(((URL.createObjectURL as jest.Mock).mock.calls[0][0] as Blob).type).toBe("image/png");

      const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff])], "scan.jpg", { type: "application/pdf" });
      rendered.rerender(
        <ReviewStep files={files} upload={jpeg} onDownload={() => undefined} onReviewChange={() => undefined} />
      );
      expect(document.querySelector("img[alt='scan.jpg']")).toBeTruthy();
      expect(document.querySelector("iframe[title='Your uploaded file']")).toBeNull();
      expect(((URL.createObjectURL as jest.Mock).mock.calls[1][0] as Blob).type).toBe("image/jpeg");
    } finally {
      rendered?.unmount();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    }
  });

  it("renders the template in a sandboxed iframe", () => {
    render(<ReviewStep files={files} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    const frame = document.querySelector("iframe[title='Document']");
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("template preview is missing");
    expect(frame.getAttribute("sandbox") || "").not.toContain("allow-scripts");
    const srcdoc = frame.srcdoc;
    expect(srcdoc).toContain("Certificate of Origin");
    expect(srcdoc).toContain("Form for China-Australia Free Trade Agreement");
    expect(srcdoc).toContain("Exporter");
    expect(srcdoc).toContain("Importer");
    expect(srcdoc).toContain("Treasury Wine Estates");
    expect(srcdoc).toContain("East Meets West Fine Wines");
  });

  it("keeps updating the preview when @context fails validation", async () => {
    render(<ReviewStep files={files} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    fireEvent.click(screen.getByRole("tab", { name: "4 · @context" }));
    const context = screen.getByRole("textbox", { name: "@context (editable)" }) as HTMLTextAreaElement;
    fireEvent.change(context, { target: { value: "{" } });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Download is paused until they are fixed.");
    expect(alert).not.toHaveTextContent("preview");
    expect(screen.getByRole("button", { name: "Download files" })).toBeDisabled();

    fireEvent.click(screen.getByRole("tab", { name: "2 · Stylesheet" }));
    const stylesheet = screen.getByRole("textbox", { name: "Stylesheet (editable)" }) as HTMLTextAreaElement;
    fireEvent.change(stylesheet, { target: { value: `${stylesheet.value}\n.live { color: #123456; }` } });
    await waitFor(() => expect(templateSrcdoc()).toContain(".live { color: #123456; }"));
  });

  it("updates the preview after typing pauses, without reloading it on each keystroke", async () => {
    render(<ReviewStep files={files} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    const template = screen.getByRole("textbox", { name: "HTML template (editable)" }) as HTMLTextAreaElement;
    fireEvent.change(template, {
      target: { value: template.value.replace("Certificate of Origin", "Edited Certificate") },
    });
    expect(template.value).toContain("Edited Certificate");
    expect(templateSrcdoc()).toContain("Certificate of Origin");
    await waitFor(() => expect(templateSrcdoc()).toContain("Edited Certificate"));
    expect(templateSrcdoc()).not.toContain("Certificate of Origin");

    fireEvent.click(screen.getByRole("tab", { name: "3 · credentialSubject" }));
    const subject = screen.getByRole("textbox", { name: "credentialSubject (editable)" }) as HTMLTextAreaElement;
    fireEvent.change(subject, { target: { value: subject.value.replace("Treasury Wine Estates", "New Winery") } });
    expect(templateSrcdoc()).toContain("Treasury Wine Estates");
    await waitFor(() => expect(templateSrcdoc()).toContain("New Winery"));
    expect(templateSrcdoc()).not.toContain("Treasury Wine Estates");

    fireEvent.click(screen.getByRole("tab", { name: "2 · Stylesheet" }));
    const stylesheet = screen.getByRole("textbox", { name: "Stylesheet (editable)" }) as HTMLTextAreaElement;
    fireEvent.change(stylesheet, { target: { value: `${stylesheet.value}\n.edited { color: #123456; }` } });
    expect(templateSrcdoc()).not.toContain(".edited { color: #123456; }");
    await waitFor(() => expect(templateSrcdoc()).toContain(".edited { color: #123456; }"));
  });

  it("shows markup in a credentialSubject value as text", () => {
    const marked = {
      ...files,
      credentialSubject: {
        ...files.credentialSubject,
        exporterName: { key: "Name", value: '<img src="x" onerror="alert(1)">' },
      },
    };
    render(<ReviewStep files={marked} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    const srcdoc = templateSrcdoc();
    expect(srcdoc).toContain('&lt;img src="x" onerror="alert(1)"&gt;');
    expect(srcdoc).not.toContain('<img src="x"');
    expect(document.querySelector("[data-testid='inline-template-preview'] img")).toBeNull();
  });

  it("renders a data-image credentialSubject value on an image field", () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const signed = {
      ...files,
      template: `${files.template}<img alt="Signature" data-field="exporterName">`,
      credentialSubject: {
        ...files.credentialSubject,
        exporterName: { key: "Signature", value: src },
      },
    };
    render(<ReviewStep files={signed} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    expect(templateSrcdoc()).toContain(`src="${src}"`);
  });

  it("does not run a script pasted into the template", () => {
    const attacked = { ...files, template: `${files.template}<script>window.__xss=1</script>` };
    render(<ReviewStep files={attacked} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    const frame = document.querySelector("iframe[title='Document']");
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("template preview is missing");
    expect(frame.getAttribute("sandbox") || "").not.toContain("allow-scripts");
  });

  it("leaves an empty credentialSubject value blank", () => {
    const empty = {
      ...files,
      credentialSubject: {
        exporterName: { key: "Name", value: "" },
        importerName: { key: "Name", value: "East Meets West Fine Wines" },
      },
    };
    render(<ReviewStep files={empty} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    const srcdoc = templateSrcdoc();
    expect(srcdoc).toContain("East Meets West Fine Wines");
    expect(srcdoc).not.toContain(">exporterName<");
  });

  it("restores a page-owned draft after remount and keeps it for download", () => {
    const original = draftFromFiles(files);
    const saved = { ...original, tpl: original.tpl.replace("Certificate of Origin", "Edited Certificate") };
    const onReviewChange = jest.fn();
    const onDownload = jest.fn();

    const first = render(
      <ReviewStep files={files} upload={null} draft={saved} onDownload={onDownload} onReviewChange={onReviewChange} />
    );

    expect(screen.getByRole("textbox", { name: "HTML template (editable)" })).toHaveValue(saved.tpl);
    expect(onReviewChange).toHaveBeenCalled();
    onReviewChange.mock.calls.forEach(([state]) => {
      expect(state.draft.tpl).toBe(saved.tpl);
    });
    fireEvent.click(screen.getByRole("button", { name: "Download files" }));
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ tpl: saved.tpl }));

    first.unmount();
    onReviewChange.mockClear();
    onDownload.mockClear();

    render(
      <ReviewStep files={files} upload={null} draft={saved} onDownload={onDownload} onReviewChange={onReviewChange} />
    );
    expect(screen.getByRole("textbox", { name: "HTML template (editable)" })).toHaveValue(saved.tpl);
    onReviewChange.mock.calls.forEach(([state]) => {
      expect(state.draft.tpl).toBe(saved.tpl);
    });
    fireEvent.click(screen.getByRole("button", { name: "Download files" }));
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ tpl: saved.tpl }));
  });

  it("opens the named file tab and selects the error line", () => {
    const broken = {
      ...files,
      template: '<h1>Certificate of Origin</h1>\n<label>COO ID\n<span data-field="exporterName"></span>',
    };
    render(<ReviewStep files={broken} upload={null} onDownload={() => undefined} onReviewChange={() => undefined} />);
    expect(screen.getByText(/add one in the HTML template and it is added to both/)).toBeInTheDocument();
    expect(
      screen.getByText(/Renamed and new data-field names are copied to the credentialSubject and @context/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "2 · Stylesheet" }));
    const error = screen.getByRole("button", { name: /<label> is never closed/ });
    const line = Number(error.textContent?.match(/line (\d+)/)?.[1]);
    fireEvent.click(error);
    const editor = screen.getByRole("textbox", { name: "HTML template (editable)" }) as HTMLTextAreaElement;
    const rows = editor.value.split("\n");
    const start = rows.slice(0, line - 1).reduce((total, row) => total + row.length + 1, 0);
    expect(document.activeElement).toBe(editor);
    expect(editor.selectionStart).toBe(start);
    expect(editor.selectionEnd).toBe(start + rows[line - 1].length);
    expect(rows[line - 1]).toContain("<label>");
  });

  it("downloads credentialSubject with keys and labels and empty values", async () => {
    const draft = draftFromFiles(files);
    expect(JSON.parse(clearedSubject(draft.cs))).toEqual({
      credentialSubject: {
        exporterName: { key: "Name", value: "" },
        importerName: { key: "Name", value: "" },
      },
    });
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    let blob: Blob | undefined;
    URL.createObjectURL = jest.fn((value: Blob) => {
      blob = value;
      return "blob:preview";
    });
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    try {
      downloadZip(files.documentType, draft);
      if (!blob) throw new Error("download did not create a blob");
      const archive = blob;
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(archive);
      });
      expect(text).toContain("credentialSubject.json");
      expect(text).toContain("context.json");
      expect(text).not.toContain("context.jsonld");
      expect(text).toContain('"exporterName"');
      expect(text).toContain('"key": "Name"');
      expect(text).toContain('"value": ""');
      expect(text).not.toContain("Treasury Wine Estates");
      expect(text).not.toContain("East Meets West Fine Wines");
    } finally {
      click.mockRestore();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    }
  });

  it("writes image bindings as data-field-src and leaves text bindings unchanged", async () => {
    const signature = "data:image/png;base64,iVBORw0KGgo=";
    const draft = {
      ...draftFromFiles(files),
      tpl: [
        '<span data-field="exporterName"></span>',
        `<img alt="Signature" data-field="exporterName" src="${signature}">`,
        '<img alt="Seal" data-field-src="importerName">',
        '<img alt="Logo" src="logo.png">',
      ].join(""),
    };
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    let blob: Blob | undefined;
    URL.createObjectURL = jest.fn((value: Blob) => {
      blob = value;
      return "blob:preview";
    });
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    try {
      downloadZip(files.documentType, draft);
      if (!blob) throw new Error("download did not create a blob");
      const archive = blob;
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(archive);
      });
      expect(draft.tpl).toContain('<img alt="Signature" data-field="exporterName"');
      expect(text).toContain('<span data-field="exporterName"></span>');
      expect(text).toContain(`<img alt="Signature" src="${signature}" data-field-src="exporterName">`);
      expect(text).not.toContain('data-field="exporterName" src=');
      expect(text).toContain('<img alt="Seal" data-field-src="importerName">');
      expect(text).toContain('<img alt="Logo" src="logo.png">');
    } finally {
      click.mockRestore();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    }
  });
});

describe("field sync", () => {
  const context = {
    "@context": {
      "@version": 1.1,
      doc: "https://trustvc.io/context/document.json#",
      Document: {
        "@id": "doc:Document",
        "@context": {
          exporterName: { "@id": "doc:exporterName", "@type": "xsd:string" },
          importerName: { "@id": "doc:importerName", "@type": "xsd:string" },
        },
      },
    },
  };
  const replaceLast = (text: string, from: string, to: string) => {
    const at = text.lastIndexOf(from);
    return `${text.slice(0, at)}${to}${text.slice(at + from.length)}`;
  };
  const base = {
    tpl: '<span data-field="exporterName"></span><span data-field="importerName"></span>',
    css: ".page{color:#424448}",
    cs: JSON.stringify({
      credentialSubject: {
        exporterName: { key: "Name", value: "ABC" },
        importerName: { key: "Name", value: "XYZ" },
      },
    }),
    ctx: JSON.stringify(context),
  };

  it("renames a field from the HTML template into credentialSubject and @context", () => {
    const next = syncRename(base, { ...base, tpl: base.tpl.replace("exporterName", "shipperName") }, "tpl");
    expect(next.cs).toContain('"shipperName"');
    expect(next.cs).not.toContain('"exporterName"');
    expect(next.ctx).toContain('"shipperName"');
    expect(next.ctx).toContain("doc:shipperName");
    expect(next.ctx).not.toContain("exporterName");
  });

  it("renames a data-field-src image binding from credentialSubject and leaves text bindings", () => {
    const draft = {
      ...base,
      tpl: '<span data-field="exporterName"></span><img alt="Seal" data-field-src="importerName">',
    };
    const subject = JSON.parse(draft.cs) as {
      credentialSubject: Record<string, { key: string; value: string }>;
    };
    subject.credentialSubject.buyerName = subject.credentialSubject.importerName;
    delete subject.credentialSubject.importerName;
    const next = syncRename(draft, { ...draft, cs: JSON.stringify(subject) }, "cs");
    expect(next.tpl).toContain('data-field="exporterName"');
    expect(next.tpl).toContain('data-field-src="buyerName"');
    expect(next.tpl).not.toContain("importerName");
    expect(next.ctx).toContain("buyerName");
  });

  it("renames case-insensitive attribute names only when the binding value matches exactly", () => {
    const draft = {
      ...base,
      tpl: [
        '<span DATA-FIELD="exporterName"></span>',
        '<span data-field="exporterName"></span>',
        "<span data-field='exporterName'></span>",
        '<span data-field="ExporterName"></span>',
        '<img DATA-FIELD-SRC="importerName">',
        '<img data-field-src="ImporterName">',
      ].join(""),
    };
    const renamedExporter = JSON.parse(draft.cs);
    renamedExporter.credentialSubject.shipperName = renamedExporter.credentialSubject.exporterName;
    delete renamedExporter.credentialSubject.exporterName;
    const afterExporter = syncRename(draft, { ...draft, cs: JSON.stringify(renamedExporter) }, "cs");
    const renamedImporter = JSON.parse(afterExporter.cs);
    renamedImporter.credentialSubject.buyerName = renamedImporter.credentialSubject.importerName;
    delete renamedImporter.credentialSubject.importerName;
    const next = syncRename(afterExporter, { ...afterExporter, cs: JSON.stringify(renamedImporter) }, "cs");
    expect(next.tpl).toContain('DATA-FIELD="shipperName"');
    expect(next.tpl).toContain('<span data-field="shipperName"></span>');
    expect(next.tpl).toContain("<span data-field='shipperName'></span>");
    expect(next.tpl).toContain('data-field="ExporterName"');
    expect(next.tpl).toContain('DATA-FIELD-SRC="buyerName"');
    expect(next.tpl).toContain('data-field-src="ImporterName"');
    expect(next.tpl).not.toContain("exporterName");
    expect(next.tpl).not.toContain('data-field-src="importerName"');
  });

  it("does not treat a longer attribute name as a data-field binding", () => {
    const draft = {
      ...base,
      tpl: '<span my-data-field="exporterName"></span><span data-field="exporterName"></span><img data-field-srcset="seal" data-field-src="importerName">',
    };
    const subject = JSON.parse(draft.cs) as {
      credentialSubject: Record<string, { key: string; value: string }>;
    };
    subject.credentialSubject.shipperName = subject.credentialSubject.exporterName;
    delete subject.credentialSubject.exporterName;
    const next = syncRename(draft, { ...draft, cs: JSON.stringify(subject) }, "cs");
    expect(next.tpl).toContain('my-data-field="exporterName"');
    expect(next.tpl).toContain('data-field-srcset="seal"');
    expect(next.tpl).toContain('<span data-field="shipperName">');
    expect(next.tpl).toContain('data-field-src="importerName"');
    expect(next.tpl).not.toContain('<span data-field="exporterName">');
    const issues = checkDraft({
      ...draft,
      tpl: '<span my-data-field="exporterName"></span><img data-field-srcset="seal">',
    });
    expect(issues.some((issue) => issue.tab === "tpl" && issue.message.includes("exporterName"))).toBe(false);
    expect(issues.some((issue) => issue.tab === "tpl" && issue.message.includes("seal"))).toBe(false);
  });

  it("renames only quoted binding attributes on tags", () => {
    const tpl = [
      '<span data-field = "exporterName"></span>',
      "<span data-field='exporterName'></span>",
      "<div title=\"data-field='exporterName'\">",
      'data-field="exporterName"',
      '<!-- <span data-field="exporterName"></span> -->',
      '<span data-field="ExporterName"></span>',
      "</div>",
    ].join("");
    const draft = { ...base, tpl };
    const subject = JSON.parse(draft.cs) as {
      credentialSubject: Record<string, { key: string; value: string }>;
    };
    subject.credentialSubject.shipperName = subject.credentialSubject.exporterName;
    delete subject.credentialSubject.exporterName;
    const next = syncRename(draft, { ...draft, cs: JSON.stringify(subject) }, "cs");
    expect(next.tpl).toBe(
      [
        '<span data-field = "shipperName"></span>',
        "<span data-field='shipperName'></span>",
        "<div title=\"data-field='exporterName'\">",
        'data-field="exporterName"',
        '<!-- <span data-field="exporterName"></span> -->',
        '<span data-field="ExporterName"></span>',
        "</div>",
      ].join("")
    );
  });

  it("rejects a data-field-src name that is missing from the credentialSubject", () => {
    const issues = checkDraft({
      tpl: '<span data-field="exporterName"></span><img alt="Seal" data-field-src="seal">',
      css: ".page{color:#424448}",
      cs: JSON.stringify({ credentialSubject: { exporterName: { key: "Name", value: "Ada" } } }),
      ctx: JSON.stringify({ "@context": { exporterName: "https://example.test/exporterName" } }),
    });
    expect(issues.some((issue) => issue.tab === "tpl" && issue.message.includes('data-field="seal"'))).toBe(true);
    expect(issues.some((issue) => issue.message.includes("exporterName"))).toBe(false);
  });

  it("renames a field from credentialSubject into the HTML template and @context", () => {
    const subject = JSON.parse(base.cs);
    subject.credentialSubject.shipperName = subject.credentialSubject.exporterName;
    delete subject.credentialSubject.exporterName;
    const next = syncRename(base, { ...base, cs: JSON.stringify(subject) }, "cs");
    expect(next.tpl).toContain('data-field="shipperName"');
    expect(next.tpl).not.toContain('data-field="exporterName"');
    expect(next.ctx).toContain("doc:shipperName");
  });

  it("renames a field from @context into the HTML template and credentialSubject", () => {
    const renamed = JSON.parse(base.ctx);
    const terms = renamed["@context"].Document["@context"];
    terms.shipperName = { ...terms.exporterName, "@id": "doc:shipperName" };
    delete terms.exporterName;
    const next = syncRename(base, { ...base, ctx: JSON.stringify(renamed) }, "ctx");
    expect(next.tpl).toContain('data-field="shipperName"');
    expect(next.cs).toContain('"shipperName"');
    expect(next.cs).not.toContain('"exporterName"');
  });

  it("adds a new HTML field and removes it when its last use is gone", () => {
    const added = syncRename(base, { ...base, tpl: `${base.tpl}<span data-field="vesselName"></span>` }, "tpl");
    expect(JSON.parse(added.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(added.ctx)["@context"].Document["@context"].vesselName["@id"]).toBe("doc:vesselName");
    const removed = syncRename(added, { ...added, tpl: base.tpl }, "tpl");
    expect(JSON.parse(removed.cs).credentialSubject.vesselName).toBeUndefined();
    expect(JSON.parse(removed.ctx)["@context"].Document["@context"].vesselName).toBeUndefined();
  });

  it("does not copy an invalid field name", () => {
    const next = syncRename(base, { ...base, tpl: base.tpl.replace("exporterName", "1bad") }, "tpl");
    expect(next.cs).toContain('"exporterName"');
    expect(next.ctx).toContain("exporterName");
    expect(next.cs).not.toContain("1bad");
  });

  it("keeps the field data and context term when a data-field is cleared and typed again", () => {
    const ctx = JSON.parse(base.ctx);
    ctx["@context"].Document["@context"].exporterName = {
      "@id": "https://example.test/fields/exporter",
      "@type": "xsd:token",
    };
    const draft = { ...base, ctx: JSON.stringify(ctx) };
    const cleared = syncRename(
      draft,
      { ...draft, tpl: draft.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const retyped = syncRename(
      cleared,
      { ...cleared, tpl: cleared.tpl.replace('data-field=""', 'data-field="exporterName"') },
      "tpl"
    );
    expect(JSON.parse(retyped.cs).credentialSubject.exporterName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].exporterName).toEqual({
      "@id": "https://example.test/fields/exporter",
      "@type": "xsd:token",
    });

    const renamed = syncRename(
      cleared,
      { ...cleared, tpl: cleared.tpl.replace('data-field=""', 'data-field="shipperName"') },
      "tpl"
    );
    expect(JSON.parse(renamed.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(renamed.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(renamed.ctx)["@context"].Document["@context"].shipperName).toEqual({
      "@id": "https://example.test/fields/exporter",
      "@type": "xsd:token",
    });
    expect(JSON.parse(renamed.ctx)["@context"].Document["@context"].exporterName).toBeUndefined();
    expect(JSON.parse(renamed.cs).credentialSubject.importerName).toEqual({ key: "Name", value: "XYZ" });
  });

  it("creates a new entry for a new blank field and still renames the cleared field", () => {
    const ctx = JSON.parse(base.ctx);
    ctx["@context"].Document["@context"].exporterName = {
      "@id": "https://example.test/fields/exporter",
      "@type": "xsd:token",
    };
    const draft = { ...base, ctx: JSON.stringify(ctx) };
    const cleared = syncRename(
      draft,
      { ...draft, tpl: draft.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const withBlank = syncRename(cleared, { ...cleared, tpl: `${cleared.tpl}<span data-field=""></span>` }, "tpl");
    const namedBlank = syncRename(
      withBlank,
      { ...withBlank, tpl: replaceLast(withBlank.tpl, 'data-field=""', 'data-field="vesselName"') },
      "tpl"
    );
    expect(JSON.parse(namedBlank.cs).credentialSubject.exporterName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(namedBlank.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(namedBlank.ctx)["@context"].Document["@context"].exporterName).toEqual({
      "@id": "https://example.test/fields/exporter",
      "@type": "xsd:token",
    });
    expect(JSON.parse(namedBlank.ctx)["@context"].Document["@context"].vesselName).toEqual({
      "@id": "doc:vesselName",
      "@type": "xsd:string",
    });

    const retyped = syncRename(
      namedBlank,
      { ...namedBlank, tpl: namedBlank.tpl.replace('data-field=""', 'data-field="shipperName"') },
      "tpl"
    );
    expect(JSON.parse(retyped.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(retyped.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(retyped.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].shipperName).toEqual({
      "@id": "https://example.test/fields/exporter",
      "@type": "xsd:token",
    });
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].exporterName).toBeUndefined();
  });

  it("does not give a blank inserted before a cleared field that field's origin", () => {
    const cleared = syncRename(
      base,
      { ...base, tpl: base.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const prepended = syncRename(cleared, { ...cleared, tpl: `<span data-field=""></span>${cleared.tpl}` }, "tpl");
    const namedNew = syncRename(
      prepended,
      { ...prepended, tpl: prepended.tpl.replace('data-field=""', 'data-field="vesselName"') },
      "tpl"
    );
    expect(JSON.parse(namedNew.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(namedNew.cs).credentialSubject.exporterName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(namedNew.ctx)["@context"].Document["@context"].vesselName["@id"]).toBe("doc:vesselName");
    expect(JSON.parse(namedNew.ctx)["@context"].Document["@context"].exporterName["@id"]).toBe("doc:exporterName");
  });

  it("does not give a new blank field an unused credentialSubject entry", () => {
    const subject = JSON.parse(base.cs);
    subject.credentialSubject.orphanNote = { key: "Note", value: "keep me" };
    const draft = { ...base, cs: JSON.stringify(subject) };
    const withBlank = syncRename(draft, { ...draft, tpl: `${draft.tpl}<span data-field=""></span>` }, "tpl");
    const named = syncRename(
      withBlank,
      { ...withBlank, tpl: replaceLast(withBlank.tpl, 'data-field=""', 'data-field="vesselName"') },
      "tpl"
    );
    expect(JSON.parse(named.cs).credentialSubject.orphanNote).toEqual({ key: "Note", value: "keep me" });
    expect(JSON.parse(named.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(named.ctx)["@context"].Document["@context"].orphanNote).toBeUndefined();
    expect(JSON.parse(named.ctx)["@context"].Document["@context"].vesselName["@id"]).toBe("doc:vesselName");
  });

  it("keeps a cleared field origin across a stylesheet edit and still treats a new blank as new", () => {
    const cleared = syncRename(
      base,
      { ...base, tpl: base.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const styled = syncRename(cleared, { ...cleared, css: ".page{color:#111}" }, "css");
    const renamed = syncRename(
      styled,
      { ...styled, tpl: styled.tpl.replace('data-field=""', 'data-field="shipperName"') },
      "tpl"
    );
    expect(styled.css).toBe(".page{color:#111}");
    expect(JSON.parse(renamed.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(renamed.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(renamed.ctx)["@context"].Document["@context"].shipperName["@id"]).toBe("doc:shipperName");

    const withBlank = syncRename(styled, { ...styled, tpl: `${styled.tpl}<span data-field=""></span>` }, "tpl");
    const namedBlank = syncRename(
      withBlank,
      { ...withBlank, tpl: replaceLast(withBlank.tpl, 'data-field=""', 'data-field="vesselName"') },
      "tpl"
    );
    expect(JSON.parse(namedBlank.cs).credentialSubject.exporterName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(namedBlank.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(namedBlank.ctx)["@context"].Document["@context"].vesselName["@id"]).toBe("doc:vesselName");
  });

  it("keeps a cleared field origin across a subject edit, including invalid JSON, and still treats a new blank as new", () => {
    const cleared = syncRename(
      base,
      { ...base, tpl: base.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const subject = JSON.parse(cleared.cs);
    subject.credentialSubject.importerName = { key: "Buyer", value: "Changed" };
    const edited = syncRename(cleared, { ...cleared, cs: JSON.stringify(subject) }, "cs");
    const broken = syncRename(edited, { ...edited, cs: "{" }, "cs");
    const restored = syncRename(broken, { ...broken, cs: edited.cs }, "cs");
    const renamed = syncRename(
      restored,
      { ...restored, tpl: restored.tpl.replace('data-field=""', 'data-field="shipperName"') },
      "tpl"
    );
    expect(JSON.parse(renamed.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(renamed.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(renamed.cs).credentialSubject.importerName).toEqual({ key: "Buyer", value: "Changed" });
    expect(JSON.parse(renamed.ctx)["@context"].Document["@context"].shipperName["@id"]).toBe("doc:shipperName");

    const withBlank = syncRename(edited, { ...edited, tpl: `${edited.tpl}<span data-field=""></span>` }, "tpl");
    const namedBlank = syncRename(
      withBlank,
      { ...withBlank, tpl: replaceLast(withBlank.tpl, 'data-field=""', 'data-field="vesselName"') },
      "tpl"
    );
    expect(JSON.parse(namedBlank.cs).credentialSubject.exporterName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(namedBlank.cs).credentialSubject.vesselName).toEqual({ key: "vesselName", value: "" });
    expect(JSON.parse(namedBlank.ctx)["@context"].Document["@context"].vesselName["@id"]).toBe("doc:vesselName");
  });

  it("keeps a cleared field origin across a context edit, including invalid JSON", () => {
    const cleared = syncRename(
      base,
      { ...base, tpl: base.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const contextJson = JSON.parse(cleared.ctx);
    contextJson["@context"].Document["@context"].importerName["@type"] = "xsd:token";
    const edited = syncRename(cleared, { ...cleared, ctx: JSON.stringify(contextJson) }, "ctx");
    const broken = syncRename(edited, { ...edited, ctx: "{" }, "ctx");
    const restored = syncRename(broken, { ...broken, ctx: edited.ctx }, "ctx");
    const renamed = syncRename(
      restored,
      { ...restored, tpl: restored.tpl.replace('data-field=""', 'data-field="shipperName"') },
      "tpl"
    );
    expect(JSON.parse(renamed.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(renamed.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(renamed.ctx)["@context"].Document["@context"].shipperName).toEqual({
      "@id": "doc:shipperName",
      "@type": "xsd:string",
    });
    expect(JSON.parse(renamed.ctx)["@context"].Document["@context"].importerName["@type"]).toBe("xsd:token");
  });

  it("keeps a shared field when a cleared duplicate is named after the subject key moves", () => {
    const shared = {
      ...base,
      tpl: '<span data-field="exporterName"></span><span data-field="exporterName"></span>',
    };
    const cleared = syncRename(
      shared,
      { ...shared, tpl: shared.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const subject = JSON.parse(cleared.cs) as {
      credentialSubject: Record<string, { key: string; value: string }>;
    };
    subject.credentialSubject.shipperName = subject.credentialSubject.exporterName;
    delete subject.credentialSubject.exporterName;
    const renamed = syncRename(cleared, { ...cleared, cs: JSON.stringify(subject) }, "cs");
    const named = syncRename(
      renamed,
      { ...renamed, tpl: renamed.tpl.replace('data-field=""', 'data-field="consigneeName"') },
      "tpl"
    );
    expect(named.tpl).toContain('data-field="shipperName"');
    expect(named.tpl).toContain('data-field="consigneeName"');
    expect(JSON.parse(named.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(named.cs).credentialSubject.consigneeName).toEqual({ key: "consigneeName", value: "" });
    expect(JSON.parse(named.ctx)["@context"].Document["@context"].shipperName).toEqual({
      "@id": "doc:shipperName",
      "@type": "xsd:string",
    });
    expect(JSON.parse(named.ctx)["@context"].Document["@context"].consigneeName["@id"]).toBe("doc:consigneeName");

    const retyped = syncRename(
      renamed,
      { ...renamed, tpl: renamed.tpl.replace('data-field=""', 'data-field="exporterName"') },
      "tpl"
    );
    expect(retyped.tpl).toContain('data-field="shipperName"');
    expect(JSON.parse(retyped.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(retyped.cs).credentialSubject.exporterName).toEqual({ key: "exporterName", value: "" });
  });

  it("keeps a different pending origin when a shared key is split", () => {
    const shared = {
      ...base,
      tpl: '<span data-field="exporterName"></span><span data-field="exporterName"></span><span data-field="importerName"></span>',
    };
    const clearedExporter = syncRename(
      shared,
      { ...shared, tpl: shared.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const cleared = syncRename(
      clearedExporter,
      { ...clearedExporter, tpl: clearedExporter.tpl.replace('data-field="importerName"', 'data-field=""') },
      "tpl"
    );
    const subject = JSON.parse(cleared.cs) as {
      credentialSubject: Record<string, { key: string; value: string }>;
    };
    subject.credentialSubject.shipperName = subject.credentialSubject.exporterName;
    delete subject.credentialSubject.exporterName;
    const renamed = syncRename(cleared, { ...cleared, cs: JSON.stringify(subject) }, "cs");
    const named = syncRename(
      renamed,
      { ...renamed, tpl: renamed.tpl.replace('data-field=""', 'data-field="consigneeName"') },
      "tpl"
    );
    expect(JSON.parse(named.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(named.cs).credentialSubject.consigneeName).toEqual({ key: "consigneeName", value: "" });
    const restored = syncRename(
      named,
      { ...named, tpl: named.tpl.replace('data-field=""', 'data-field="buyerName"') },
      "tpl"
    );
    expect(JSON.parse(restored.cs).credentialSubject.buyerName).toEqual({ key: "Name", value: "XYZ" });
    expect(JSON.parse(restored.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
  });

  it("follows a credential-subject rename of a cleared field and ignores a value edit", () => {
    const cleared = syncRename(
      base,
      { ...base, tpl: base.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const subject = JSON.parse(cleared.cs);
    subject.credentialSubject.shipperName = subject.credentialSubject.exporterName;
    delete subject.credentialSubject.exporterName;
    const renamedSubject = syncRename(cleared, { ...cleared, cs: JSON.stringify(subject) }, "cs");
    const retyped = syncRename(
      renamedSubject,
      { ...renamedSubject, tpl: renamedSubject.tpl.replace('data-field=""', 'data-field="consigneeName"') },
      "tpl"
    );
    expect(JSON.parse(retyped.cs).credentialSubject.consigneeName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(retyped.cs).credentialSubject.shipperName).toBeUndefined();
    expect(JSON.parse(retyped.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].consigneeName["@id"]).toBe("doc:consigneeName");

    const valued = JSON.parse(cleared.cs);
    valued.credentialSubject.importerName = { key: "Buyer", value: "Changed" };
    const edited = syncRename(cleared, { ...cleared, cs: JSON.stringify(valued) }, "cs");
    const afterValue = syncRename(
      edited,
      { ...edited, tpl: edited.tpl.replace('data-field=""', 'data-field="shipperName"') },
      "tpl"
    );
    expect(JSON.parse(afterValue.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(afterValue.cs).credentialSubject.importerName).toEqual({ key: "Buyer", value: "Changed" });
  });

  it("follows a context rename that moves the cleared field's credential-subject key", () => {
    const cleared = syncRename(
      base,
      { ...base, tpl: base.tpl.replace('data-field="exporterName"', 'data-field=""') },
      "tpl"
    );
    const contextJson = JSON.parse(cleared.ctx);
    const terms = contextJson["@context"].Document["@context"];
    terms.shipperName = { ...terms.exporterName, "@id": "doc:shipperName" };
    delete terms.exporterName;
    const renamedContext = syncRename(cleared, { ...cleared, ctx: JSON.stringify(contextJson) }, "ctx");
    const retyped = syncRename(
      renamedContext,
      { ...renamedContext, tpl: renamedContext.tpl.replace('data-field=""', 'data-field="consigneeName"') },
      "tpl"
    );
    expect(JSON.parse(retyped.cs).credentialSubject.consigneeName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(retyped.cs).credentialSubject.shipperName).toBeUndefined();
    expect(JSON.parse(retyped.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].consigneeName).toEqual({
      "@id": "doc:consigneeName",
      "@type": "xsd:string",
    });
  });

  it("keeps the field data when an invalid data-field is corrected", () => {
    const invalid = syncRename(base, { ...base, tpl: base.tpl.replace("exporterName", "1bad") }, "tpl");
    const retyped = syncRename(invalid, { ...invalid, tpl: invalid.tpl.replace("1bad", "shipperName") }, "tpl");
    expect(JSON.parse(retyped.cs).credentialSubject.shipperName).toEqual({ key: "Name", value: "ABC" });
    expect(JSON.parse(retyped.cs).credentialSubject.exporterName).toBeUndefined();
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].shipperName).toEqual({
      "@id": "doc:shipperName",
      "@type": "xsd:string",
    });
    expect(JSON.parse(retyped.ctx)["@context"].Document["@context"].exporterName).toBeUndefined();
  });
});
