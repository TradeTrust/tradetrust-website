import { DOCS_URL, GALLERY_URL } from "../config";

export const URLS = {
  INFO: "https://tradetrust.io",
  GALLERY: GALLERY_URL,
  GITHUB: "https://github.com/TradeTrust/tradetrust-website",
  DOCS: DOCS_URL,
  FAQ: "https://www.tradetrust.io/common-error-faqs/",
};

export enum FaqType {
  GENERAL = "General",
  PRODUCT = "Product",
}

export enum TokenRegistryVersions {
  V4 = "V4",
  V5 = "V5",
}
