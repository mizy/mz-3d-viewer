import { configureCadAssets } from "../src/loaders/cad/cadAssets";

// Same directory as the app's public/wasm/prism, exposed by Storybook's staticDirs. The package's
// built entry also uses this URL because Vite relocates its JavaScript.
configureCadAssets({ baseUrl: "/prism/" });

const preview = {
  parameters: {
    layout: "fullscreen",
    controls: { expanded: true },
    backgrounds: {
      default: "viewer",
      values: [{ name: "viewer", value: "#090d12" }]
    }
  }
};

export default preview;
