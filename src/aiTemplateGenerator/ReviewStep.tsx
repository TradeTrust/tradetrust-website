import { renderInlineHtmlTemplate } from "@trustvc/trustvc";
import React, { FunctionComponent, useEffect, useMemo, useRef, useState } from "react";
import { trackTemplateEvent } from "./analytics";
import { TemplateField, TemplateFiles } from "./generate";
import {
  DraftFiles,
  FILE_NOTES,
  FileIssue,
  FileTab,
  checkDraft,
  draftFromFiles,
  inlinePreviewDocument,
  prettifyFile,
  syncRename,
} from "./templateFiles";

/** Wait until typing pauses before swapping the preview iframe, so each key does not blank the page. */
const PREVIEW_PAUSE_MS = 250;

/** Intake accepts PDF, PNG, and JPEG by extension. The browser MIME type is not the classification. */
function classifiedUpload(file: File): { blob: Blob; image: boolean } {
  const dot = file.name.lastIndexOf(".");
  const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  if (extension === ".pdf") return { blob: new Blob([file], { type: "application/pdf" }), image: false };
  if (extension === ".png") return { blob: new Blob([file], { type: "image/png" }), image: true };
  if (extension === ".jpg" || extension === ".jpeg") {
    return { blob: new Blob([file], { type: "image/jpeg" }), image: true };
  }
  return { blob: file, image: false };
}

const TABS: Array<{ id: FileTab; label: string; name: string }> = [
  { id: "tpl", label: "1 · HTML template", name: "HTML template" },
  { id: "css", label: "2 · Stylesheet", name: "Stylesheet" },
  { id: "cs", label: "3 · credentialSubject", name: "credentialSubject" },
  { id: "ctx", label: "4 · @context", name: "@context" },
];

function renderStablePreview(document: Record<string, unknown>, host: HTMLElement): void {
  const current = host.querySelector("iframe");
  const height = current instanceof HTMLIFrameElement ? current.style.height : "";
  renderInlineHtmlTemplate(document, host);
  const next = host.querySelector("iframe");
  if (next instanceof HTMLIFrameElement && height) next.style.height = height;
}

interface ReviewStepProps {
  files: TemplateFiles;
  upload: File | null;
  /** Edited files owned by the page. Restored when this step mounts again. */
  draft?: DraftFiles | null;
  onDownload: (draft: DraftFiles) => void;
  onReviewChange: (state: { draft: DraftFiles; issueCount: number }) => void;
}

export const ReviewStep: FunctionComponent<ReviewStepProps> = ({
  files,
  upload,
  draft: savedDraft = null,
  onDownload,
  onReviewChange,
}) => {
  const original = useMemo(() => draftFromFiles(files), [files]);
  const seed = savedDraft ?? original;
  const [draft, setDraft] = useState<DraftFiles>(seed);
  const [tab, setTab] = useState<FileTab>("tpl");
  const [view, setView] = useState<"template" | "upload">("template");
  const [tip, setTip] = useState(false);
  const [formatNote, setFormatNote] = useState<string | null>(null);
  const [uploadPreview, setUploadPreview] = useState<{ url: string; image: boolean } | null>(null);
  const [cursor, setCursor] = useState<{ tab: FileTab; line: number; nonce: number } | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const previewHostRef = useRef<HTMLDivElement>(null);
  const lastSubject = useRef<Record<string, string>>({});
  const ignorePristineMount = useRef(savedDraft !== null && savedDraft !== original);

  const issues = checkDraft(draft);
  const changed = (Object.keys(original) as FileTab[]).some((key) => draft[key] !== original[key]);
  const template = draft.tpl;
  const stylesheet = draft.css;
  const subjectText = draft.cs;
  const previewDocument = useMemo(() => {
    const built = inlinePreviewDocument(
      { tpl: template, css: stylesheet, cs: subjectText, ctx: "" },
      files.documentType
    );
    const subject = (built.document.credentialSubject || {}) as Record<string, string>;
    if (built.parsed) lastSubject.current = subject;
    return { ...built.document, credentialSubject: built.parsed ? subject : lastSubject.current };
  }, [template, stylesheet, subjectText, files.documentType]);
  const [settledPreview, setSettledPreview] = useState(previewDocument);
  const settledPreviewRef = useRef(previewDocument);

  useEffect(() => {
    // Mount used to report the generated files and replace a draft the page already stored.
    if (ignorePristineMount.current && draft === original) {
      ignorePristineMount.current = false;
      return;
    }
    ignorePristineMount.current = false;
    onReviewChange({ draft, issueCount: issues.length });
  }, [draft, issues.length, onReviewChange, original]);

  useEffect(() => {
    if (!upload) {
      setUploadPreview(null);
      return undefined;
    }
    // Chrome refuses to draw a PDF inside a sandboxed iframe and shows "This page has been blocked by Chrome".
    // The blob type and the img-vs-iframe choice both follow the extension intake already accepted.
    const preview = classifiedUpload(upload);
    const url = URL.createObjectURL(preview.blob);
    setUploadPreview({ url, image: preview.image });
    return () => URL.revokeObjectURL(url);
  }, [upload]);
  const counts = issues.reduce<Record<string, number>>((total, issue) => {
    total[issue.tab] = (total[issue.tab] || 0) + 1;
    return total;
  }, {});
  const low = files.fields.filter((field) => typeof field.confidence === "number" && field.confidence < 0.85);

  const edit = (value: string) => {
    setDraft(syncRename(draft, { ...draft, [tab]: value }, tab));
  };

  const prettify = () => {
    const current = draft[tab];
    const next = prettifyFile(tab, current);
    if ((tab === "cs" || tab === "ctx") && next === current) {
      try {
        JSON.parse(current);
      } catch {
        setFormatNote("Fix the JSON in this file, then prettify it again.");
        return;
      }
    }
    setFormatNote(null);
    if (next !== current) edit(next);
  };

  const openIssue = (issue: FileIssue) => {
    setFormatNote(null);
    setTab(issue.tab);
    if (issue.line) setCursor({ tab: issue.tab, line: issue.line, nonce: Date.now() });
  };

  useEffect(() => {
    if (!cursor || cursor.tab !== tab) return;
    const editor = editorRef.current;
    if (!editor) return;
    const rows = editor.value.split("\n");
    const index = Math.min(Math.max(cursor.line, 1), rows.length) - 1;
    let start = 0;
    for (let row = 0; row < index; row += 1) start += rows[row].length + 1;
    editor.focus();
    editor.setSelectionRange(start, start + rows[index].length);
    const lineHeight = Number.parseFloat(window.getComputedStyle(editor).lineHeight);
    if (Number.isFinite(lineHeight) && lineHeight > 0) editor.scrollTop = index * lineHeight;
  }, [cursor, tab]);

  useEffect(() => {
    if (settledPreviewRef.current === previewDocument) return undefined;
    const timer = window.setTimeout(() => {
      settledPreviewRef.current = previewDocument;
      setSettledPreview(previewDocument);
    }, PREVIEW_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [previewDocument]);

  useEffect(() => {
    if (view !== "template" || !previewHostRef.current) return;
    renderStablePreview(settledPreview, previewHostRef.current);
  }, [settledPreview, view]);

  return (
    <>
      <section
        aria-label="Preview"
        className="mt-4 flex flex-col gap-4 rounded-xl border border-[#E2E3E7] bg-white px-4 py-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-y-2">
          <div className="min-w-0 max-w-full sm:max-w-[754px]">
            <div className="font-jakarta text-sm font-bold leading-normal text-[#424448]">Preview</div>
            <div className="font-jakarta text-xs font-medium leading-normal text-[#636569]">
              Built from your HTML template, stylesheet and credentialSubject. A change in those files below shows here.
            </div>
          </div>
          <div
            className="flex max-w-full flex-wrap gap-0.5 rounded-[10px] bg-[#F1F3F5] p-[3px]"
            role="tablist"
            aria-label="Preview view"
          >
            {(
              [
                ["template", "Generated template"],
                ["upload", "Your uploaded file"],
              ] as const
            ).map(([id, label]) => {
              const selected = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setView(id)}
                  className={`rounded-lg px-3 py-[9px] font-jakarta text-[13px] leading-normal ${
                    selected
                      ? "bg-white font-bold text-[#2D5FAA] shadow-[0px_1px_2px_rgba(0,0,0,0.08)]"
                      : "bg-transparent font-medium text-[#636569]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        {view === "template" && (
          <div
            ref={previewHostRef}
            data-testid="inline-template-preview"
            className="w-full overflow-hidden rounded-lg border border-[#E2E3E7] bg-white"
          />
        )}
        {view === "upload" &&
          (uploadPreview ? (
            uploadPreview.image ? (
              <img
                src={uploadPreview.url}
                alt={upload?.name || "Uploaded document"}
                className="max-h-[640px] w-full rounded-lg border border-[#E2E3E7] bg-white object-contain"
              />
            ) : (
              <iframe
                title="Your uploaded file"
                src={uploadPreview.url}
                className="h-[640px] w-full rounded-lg border border-[#E2E3E7] bg-white"
              />
            )
          ) : (
            <p className="m-0 font-jakarta text-sm text-[#636569]">The uploaded file is no longer in this session.</p>
          ))}
      </section>

      <section
        aria-label="Your template files"
        className={`mt-6 rounded-xl bg-white px-4 py-6 ${
          issues.length ? "border-2 border-[#C21F12]" : "border border-[#E7EAEC]"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="m-0 text-xl font-bold text-[#454B50]">Your template files</h3>
            <p className="mb-0 mt-1 max-w-[680px] text-sm leading-6 text-[#5F6970]">
              Every tab is editable: add elements, change labels and styles, rename fields or change the values. Rename
              a field name in the HTML template, credentialSubject or @context and the other two update to match; add
              one in the HTML template and it is added to both. The preview updates as you edit.
            </p>
          </div>
          <div className="relative flex items-center gap-2">
            {changed && (
              <button
                type="button"
                onClick={() => {
                  trackTemplateEvent("reset", { step: 3 });
                  setDraft(original);
                }}
                className="min-h-9 rounded-xl border border-[#D1D5D9] bg-white px-2.5 text-xs font-bold text-[#2D5FAA]"
              >
                Reset all files
              </button>
            )}
            <button
              type="button"
              aria-label="Label or field name — which is which?"
              aria-expanded={tip}
              onClick={() => setTip((open) => !open)}
              className="flex h-11 w-11 items-center justify-center border-0 bg-transparent text-[#6E787F]"
            >
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </button>
            {tip && (
              <div
                role="tooltip"
                className="absolute right-0 top-11 z-20 w-[360px] max-w-[calc(100vw-48px)] rounded-lg border border-[#E7EAEC] bg-white p-4 text-[#454B50] shadow-lg"
              >
                <div className="text-sm font-bold">Label or field name — which is which?</div>
                <p className="mb-0 mt-2 text-[13px] leading-5 text-[#5F6970]">
                  <strong className="text-[#454B50]">Label</strong> is the words printed on the document, stored as key.{" "}
                  <strong className="text-[#454B50]">Field name</strong> is the data-field value, such as
                  data-field=&quot;exporterName&quot;. Editing is free and never uses an AI attempt.
                </p>
              </div>
            )}
          </div>
        </div>

        {low.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-[#5F6970]">
            <span>The AI was less sure about these fields. Check them in the preview:</span>
            {low.map((field: TemplateField) => (
              <span key={field.id} className="rounded-lg bg-[#FFF7E2] px-2 py-0.5 text-xs font-bold text-[#8A5A00]">
                {field.group ? `${field.group} · ` : ""}
                {field.label} {Math.round((field.confidence || 0) * 100)}%
              </span>
            ))}
          </div>
        )}

        <div role="tablist" aria-label="Template files" className="mt-4 flex items-end overflow-x-auto">
          {TABS.map((item) => {
            const count = counts[item.id] || 0;
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={count ? `${item.label}, ${count} ${count === 1 ? "error" : "errors"}` : item.label}
                onClick={() => {
                  setFormatNote(null);
                  setTab(item.id);
                }}
                className={`mr-2 inline-flex min-h-11 flex-none items-center whitespace-nowrap rounded-t-xl border border-b-0 px-3 text-sm ${
                  selected ? "border-[#1E242A] bg-[#1E242A] text-white" : "border-[#E7EAEC] bg-[#E7EAEC] text-[#454B50]"
                }`}
              >
                {item.label}
                {count > 0 && (
                  <span className="ml-2 rounded-full bg-[#C21F12] px-1.5 text-xs font-bold text-white">{count}</span>
                )}
              </button>
            );
          })}
        </div>
        <div
          className={`overflow-hidden rounded-b-xl rounded-tr-xl border-2 bg-[#1E242A] ${
            counts[tab] ? "border-[#E5675A]" : "border-[#1E242A]"
          }`}
        >
          <div className="flex items-center justify-end gap-3 px-3 py-2">
            {formatNote && <p className="m-0 mr-auto min-w-0 text-xs leading-5 text-[#E5675A]">{formatNote}</p>}
            <button
              type="button"
              onClick={prettify}
              aria-label={`Prettify ${TABS.find((item) => item.id === tab)?.name}`}
              className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-[#8AA0B4] bg-[#1E242A] px-2.5 text-xs font-bold text-[#DFE7EE]"
            >
              Prettify
            </button>
          </div>
          <textarea
            ref={editorRef}
            value={draft[tab]}
            onFocus={(event) => {
              event.currentTarget.dataset.saved = event.currentTarget.value;
            }}
            onBlur={(event) => {
              if (event.currentTarget.dataset.saved !== event.currentTarget.value)
                trackTemplateEvent("edit", { step: 3 });
            }}
            onChange={(event) => edit(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            aria-label={`${TABS.find((item) => item.id === tab)?.name} (editable)`}
            aria-invalid={Boolean(counts[tab])}
            aria-describedby="file-errors"
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
            className="box-border block h-[360px] w-full resize-y overflow-auto border-0 bg-[#1E242A] p-4 font-mono text-[12.5px] leading-7 text-[#DFE7EE] outline-offset-2 md:h-[560px]"
          />
        </div>
        <p className="mb-0 mt-2 text-xs leading-5 text-[#5F6970]">
          {FILE_NOTES[tab]} Use it with the TrustVC CLI or TrustVC SDK, or in ref.tradetrust.io/creator (coming later).
        </p>

        {issues.length > 0 && (
          <div
            id="file-errors"
            role="alert"
            className="mt-3 rounded-lg border border-[#C21F12] bg-[#FDECEA] px-4 py-3 text-[#7A160E]"
          >
            <div className="text-sm font-bold">
              {issues.length} {issues.length === 1 ? "error" : "errors"}. Download is paused until they are fixed.
            </div>
            <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
              {issues.map((issue, index) => (
                <li key={`${issue.tab}-${issue.line}-${index}`}>
                  <button
                    type="button"
                    onClick={() => openIssue(issue)}
                    className="min-h-9 w-full rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] leading-6 text-[#7A160E]"
                  >
                    <strong>
                      {TABS.find((item) => item.id === issue.tab)?.name}
                      {issue.line ? `, line ${issue.line}` : ""}:
                    </strong>{" "}
                    {issue.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {issues.length > 0 && (
          <span className="font-jakarta text-sm text-[#A3170D]">Fix the errors above to download.</span>
        )}
        <button
          type="button"
          disabled={issues.length > 0}
          onClick={() => onDownload(draft)}
          className={`inline-flex min-h-12 items-center justify-center rounded-xl px-3 py-2 font-jakarta text-base font-bold leading-5 ${
            issues.length
              ? "cursor-not-allowed border border-[#E7EAEC] bg-[#E7EAEC] text-[#5F6970]"
              : "border border-[#2D5FAA] bg-[#2D5FAA] text-white"
          }`}
        >
          Download files
        </button>
      </div>
    </>
  );
};
