import { el } from "./primitives.js";

const labels = ["成长进度", "本局表现", "全场战绩"];
const installed = new WeakMap();

// The host focuses the first [data-nav] when opening a page. On wide screens
// all tabs are hidden, so leave the keyboard on the first report action.
export function focusReportPage(page) {
  const selected = page?.querySelector('.report-tabs [aria-selected="true"]');
  selected?.focus({ preventScroll: true });
  if (!selected || page.ownerDocument.activeElement !== selected)
    page?.querySelector(".e-btns [data-nav]")?.focus({ preventScroll: true });
}

function allowPanelScroll(event) {
  // Keep the menu's global arrow handler from moving focus out of a long report.
  if (event.target === event.currentTarget && (event.key === "ArrowUp" || event.key === "ArrowDown"))
    event.stopPropagation();
}

export function installReportTabs(page, { cooperative = false } = {}) {
  const columns = page?.querySelector(".e-cols");
  const previous = page?.querySelector(".report-tabs");
  const panels = columns ? [...page.querySelectorAll(".e-cols > .e-col")] : [];
  const prior = installed.get(previous);
  if (prior?.cooperative === cooperative && prior.panels.length === panels.length &&
      panels.every((panel, i) => panel === prior.panels[i])) return previous;
  previous?.remove();
  if (!panels.length) return null;

  const doc = page.ownerDocument;
  const tabs = el("nav", { doc, className: "report-tabs", role: "tablist", "aria-label": "对局结算详情" });
  const entries = [];
  for (const [index, panel] of panels.entries()) {
    if (cooperative && index === 0) {
      if (panel.id === "report-panel-0") {
        for (const key of ["id", "role", "tabindex", "aria-labelledby", "data-report-active"])
          panel.removeAttribute(key);
        panel.removeEventListener("keydown", allowPanelScroll);
      }
      continue;
    }
    panel.id = `report-panel-${index}`;
    panel.setAttribute("role", "tabpanel");
    panel.tabIndex = 0;
    panel.addEventListener("keydown", allowPanelScroll);
    const button = el("button", {
      doc, type: "button", id: `report-tab-${index}`, role: "tab", text: labels[index],
      dataset: { nav: "", report: index }, "aria-controls": panel.id,
    });
    panel.setAttribute("aria-labelledby", button.id);
    const entry = { panel, button, index };
    button.addEventListener("click", () => select(entry));
    entries.push(entry);
    tabs.append(button);
  }
  if (!entries.length) return null;

  // CSS alone controls panel visibility. A resize can expose all columns.
  function select(current) {
    for (const entry of entries) {
      const selected = entry === current;
      entry.panel.toggleAttribute("data-report-active", selected);
      entry.button.setAttribute("aria-selected", String(selected));
      entry.button.tabIndex = selected ? 0 : -1;
    }
  }
  select(entries.find(entry => entry.index === 1) ?? entries[0]);
  tabs.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const current = entries.findIndex(entry => entry.button === event.target);
    if (current < 0) return;
    const count = entries.length;
    let next;
    switch (event.key || event.code) {
      case "Home": next = 0; break;
      case "End": next = count - 1; break;
      case "ArrowLeft": next = (current + count - 1) % count; break;
      case "ArrowRight": next = (current + 1) % count; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    select(entries[next]);
    entries[next].button.focus({ preventScroll: true });
  });
  page.insertBefore(tabs, columns);
  installed.set(tabs, { cooperative, panels });
  return tabs;
}
