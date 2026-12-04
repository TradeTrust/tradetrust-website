import { trackTemplateEvent } from "./analytics";

const EVENTS = [
  "sign_in",
  "sign_out",
  "generate",
  "edit",
  "reset",
  "template_error",
  "download",
  "start_over",
  "upload_new_document",
  "feedback_click",
] as const;

describe("template analytics", () => {
  beforeEach(() => {
    delete window.dataLayer;
  });

  test("each event fires once and the payload keeps only the event, feature, step, and code", () => {
    for (const name of EVENTS) {
      window.dataLayer = [];
      trackTemplateEvent(name, {
        step: 2,
        code: "NOT_A_DOCUMENT",
        email: "person@example.com",
        google_sub: "sub",
        fileName: "certificate.pdf",
        label: "Holder",
        field: "holderName",
        document: "issued to a named holder",
      });
      expect(window.dataLayer).toHaveLength(1);
      expect(window.dataLayer[0]).toEqual({
        event: `ai_template_${name}`,
        feature: "ai_template_generator",
        step: 2,
        code: "NOT_A_DOCUMENT",
      });
    }
  });
});
