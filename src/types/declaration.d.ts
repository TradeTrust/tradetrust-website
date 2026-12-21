declare module "tailwindcss/resolveConfig";

declare module "*.scss" {
  const content: { [className: string]: string };
  export default content;
}

declare module "*.css" {
  const content: { [className: string]: string };
  export default content;
}

declare module "*.md";

// Webpack resolves this loader prefix at bundle time and returns the worker file URL.
declare module "!!file-loader!pdfjs-dist/legacy/build/pdf.worker.min.js" {
  const src: string;
  export default src;
}

declare global {
  interface Window {
    ethereum: Ethereum;
    web3: {
      currentProvider: providers.Web3Provider;
    };
  }
}
