const loadConfig = (nodeEnv: string) => {
  const original = process.env.NODE_ENV;
  let config: typeof import("./index");
  jest.isolateModules(() => {
    (process.env as Record<string, string>).NODE_ENV = nodeEnv;
    config = require("./index");
  });
  (process.env as Record<string, string | undefined>).NODE_ENV = original;
  return config!;
};

describe("service URLs", () => {
  it("uses the dev services in a development build", () => {
    expect(loadConfig("development")).toMatchObject({
      ACTIONS_URL: "https://actions.dev.tradetrust.io",
      DOCS_URL: "https://docs.dev.tradetrust.io",
      GALLERY_URL: "https://gallery.dev.tradetrust.io",
    });
  });

  it.each(["production", "test"])("uses the production services when NODE_ENV is %s", (nodeEnv) => {
    expect(loadConfig(nodeEnv)).toMatchObject({
      ACTIONS_URL: "https://actions.tradetrust.io",
      DOCS_URL: "https://docs.tradetrust.io",
      GALLERY_URL: "https://gallery.tradetrust.io",
    });
  });
});
