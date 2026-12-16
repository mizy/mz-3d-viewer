import { readPreference, storePreference } from "../pwa";
import { isScenePreset, type Stage } from "../viewer";

/** @entry Apply display preferences through Stage and bind the settings controls. */
export function bindScenePresentation(stage: Stage): void {
  const preset = document.getElementById("scenePreset") as HTMLSelectElement;
  const environment = document.getElementById("environmentToggle") as HTMLInputElement;
  const lightBackground = document.getElementById("lightBackground") as HTMLInputElement;
  const transparency = document.getElementById("transparencyMode") as HTMLSelectElement;
  const savedPreset = readPreference("scenePreset");
  if (isScenePreset(savedPreset)) stage.view.setScenePreset(savedPreset);
  preset.value = stage.scenePreset;
  if (readPreference("transparency") === "sorted") stage.view.setTransparencyMode("sorted");
  transparency.value = stage.transparencyMode;
  environment.disabled = stage.scenePreset === "technical-flat";
  stage.view.setEnvironment(environment.checked);
  stage.view.setLightBackground(lightBackground.checked);

  preset.addEventListener("change", () => {
    if (!isScenePreset(preset.value)) return;
    stage.view.setScenePreset(preset.value);
    environment.disabled = preset.value === "technical-flat";
    storePreference("scenePreset", preset.value);
  });
  environment.addEventListener("change", () => stage.view.setEnvironment(environment.checked));
  lightBackground.addEventListener("change", () => stage.view.setLightBackground(lightBackground.checked));
  transparency.addEventListener("change", () => {
    const mode = transparency.value === "sorted" ? "sorted" : "weighted";
    stage.view.setTransparencyMode(mode);
    storePreference("transparency", mode);
  });
}
