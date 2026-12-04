import type { DisplayStyle } from "../viewer/stage";

export const DISPLAY_MODES = [
  { style: "solid", label: "实体", detail: "仅显示表面" },
  { style: "edges", label: "带边线", detail: "表面与 CAD 边界" },
  { style: "wireframe", label: "线框", detail: "显示三角网格" },
  { style: "xray", label: "X 光", detail: "半透明查看内部" }
] as const;

/** @entry Bind the dock's display selector to the active scene style. */
export function bindDisplayMenu(
  trigger: HTMLButtonElement, menu: HTMLElement, select: (style: DisplayStyle) => void
) {
  const current = trigger.querySelector<HTMLElement>(".display-mode-label")!;
  const options = DISPLAY_MODES.map(mode => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "display-option";
    button.setAttribute("role", "menuitemradio");
    button.tabIndex = -1;
    button.dataset["style"] = mode.style;
    const label = document.createElement("span");
    label.textContent = mode.label;
    const detail = document.createElement("small");
    detail.id = `display-detail-${mode.style}`;
    detail.textContent = mode.detail;
    button.setAttribute("aria-label", mode.label);
    button.setAttribute("aria-describedby", detail.id);
    button.append(label, detail);
    button.addEventListener("click", () => {
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      select(mode.style);
    });
    menu.append(button);
    return { mode, button, detail };
  });
  const enabled = () => options.map(({ button }) => button).filter(button => !button.disabled);

  trigger.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!menu.matches(":popover-open")) trigger.click();
  });
  menu.addEventListener("toggle", () => {
    const open = menu.matches(":popover-open");
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      const buttons = enabled();
      (buttons.find(button => button.getAttribute("aria-checked") === "true") ?? buttons[0])?.focus();
    }
  });
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      return;
    }
    const buttons = enabled();
    const index = buttons.findIndex(button => button === document.activeElement);
    let next: number;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = buttons.length - 1; break;
      case "ArrowUp": next = (index + buttons.length - 1) % buttons.length; break;
      case "ArrowDown": next = (index + 1) % buttons.length; break;
      default: return;
    }
    event.preventDefault();
    buttons[next]?.focus();
  });
  menu.addEventListener("focusout", event => {
    if (event.relatedTarget instanceof Node && event.relatedTarget !== trigger &&
        !menu.contains(event.relatedTarget)) menu.hidePopover();
  });

  return function sync(style: DisplayStyle, hasModel: boolean, hasEdges: boolean): void {
    if (!hasModel) menu.hidePopover();
    trigger.disabled = !hasModel;
    const label = DISPLAY_MODES.find(mode => mode.style === style)!.label;
    current.textContent = label;
    trigger.setAttribute("aria-label", `显示模式：${label}`);
    for (const { mode, button, detail } of options) {
      button.setAttribute("aria-checked", String(mode.style === style));
      button.disabled = mode.style === "edges" && !hasEdges;
      detail.textContent = button.disabled ? "当前场景无 CAD 边界" : mode.detail;
    }
  };
}
