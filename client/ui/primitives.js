// Reusable, zero-framework DOM primitives for menus, pages, buttons, and modals.
// All dynamic text is assigned via textContent (never raw HTML interpolation).

export const STANDARD_LEGEND = Object.freeze([
  Object.freeze({ keys: Object.freeze(["↑", "↓"]), label: "导航" }),
  Object.freeze({ keys: Object.freeze(["ENTER"]), label: "选择" }),
  Object.freeze({ keys: Object.freeze(["ESC"]), label: "返回" }),
]);

function appendChildren(parent, items, doc) {
  for (const item of items) {
    if (item == null || item === false || item === true) continue;
    if (Array.isArray(item)) {
      appendChildren(parent, item, doc);
    } else if (typeof item === "string" || typeof item === "number") {
      parent.append(doc.createTextNode ? doc.createTextNode(String(item)) : String(item));
    } else {
      parent.append(item);
    }
  }
}

export function el(tag, props = null, ...children) {
  const doc = props?.doc ?? globalThis.document;
  const node = doc.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || key === "doc") continue;
      if (key === "className") {
        if (value) node.className = value;
      } else if (key === "text") {
        node.textContent = String(value);
      } else if (key === "dataset") {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (key === "attrs") {
        for (const [ak, av] of Object.entries(value)) {
          if (av !== undefined && av !== null && av !== false) {
            node.setAttribute(ak, av === true ? "" : String(av));
          }
        }
      } else if (key === "style" && typeof value === "object") {
        Object.assign(node.style, value);
      } else if (key === "on" && typeof value === "object") {
        for (const [event, handler] of Object.entries(value)) {
          if (typeof handler === "function") node.addEventListener(event, handler);
        }
      } else if (key === "hidden" || key === "disabled" || key === "selected" || key === "checked") {
        node[key] = Boolean(value);
      } else if (key === "id" || key === "type" || key === "href" || key === "target" || key === "rel" || key === "value" || key === "name" || key === "placeholder" || key === "title") {
        node[key] = value;
      } else if (key === "tabIndex") {
        node.tabIndex = value;
      } else if (key === "role" || key.startsWith("aria-")) {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children, doc);
  return node;
}

export function navButton({
  id, act, label, hint, hintId, primary = false, danger = false,
  hidden = false, disabled = false, nav = true, className = "", attrs, onClick, doc,
} = {}) {
  const classes = ["nv", primary ? "primary" : "", danger ? "danger" : "", className].filter(Boolean).join(" ");
  const dataset = {};
  if (nav) dataset.nav = "";
  if (act) dataset.act = act;
  return el("button", {
    doc, type: "button", id, className: classes, hidden, disabled, dataset, attrs,
    on: onClick ? { click: onClick } : undefined,
  },
    el("b", { doc, text: label ?? "" }),
    (hint !== undefined || hintId) ? el("em", { doc, id: hintId, text: hint ?? "" }) : null,
  );
}

export function actionButton({
  id, act, label, variant = "default", disabled = false, hidden = false,
  nav = true, className = "", attrs, dataset: extraDataset, onClick, doc,
} = {}) {
  const variantClass = variant === "primary" ? "primary" : variant === "ghost" ? "ghost" : "";
  const classes = ["btn", variantClass, className].filter(Boolean).join(" ");
  const dataset = { ...extraDataset };
  if (nav) dataset.nav = "";
  if (act) dataset.act = act;
  return el("button", {
    doc, type: "button", id, className: classes, disabled, hidden, dataset, attrs,
    on: onClick ? { click: onClick } : undefined,
    text: label ?? "",
  });
}

export function sectionHeader({
  title, titleId, meta, metaId, action, className = "", tag = "div", id, doc,
} = {}) {
  const classes = ["sech", className].filter(Boolean).join(" ");
  return el(tag, { doc, id, className: classes },
    title !== undefined ? el("span", { doc, id: titleId, text: title }) : null,
    meta !== undefined ? el("span", { doc, id: metaId, text: meta }) : null,
    action ?? null,
  );
}

export function fieldRow({
  id, label, control, asLabel = false, hidden = false, className = "", doc,
} = {}) {
  const classes = ["row", "gh-field", "online-field", className].filter(Boolean).join(" ");
  return el(asLabel ? "label" : "div", { doc, id, className: classes, hidden },
    el("span", { doc, text: label ?? "" }),
    control,
  );
}

export function selectControl({ id, ariaLabel, options = [], value, attrs, doc } = {}) {
  const select = el("select", {
    doc, id, "aria-label": ariaLabel, attrs,
  }, options.map(opt => el("option", {
    doc, value: opt.value, selected: opt.selected || (value !== undefined && opt.value === value), text: opt.label,
  })));
  if (value !== undefined) select.value = value;
  return select;
}

export function topBar({
  title, backAct, backLabel = "返回", meta, metaId, metaClass = "", doc,
} = {}) {
  const metaClasses = ["page-meta", metaClass].filter(Boolean).join(" ");
  return el("header", { doc, className: "topbar" },
    el("button", {
      doc, type: "button", className: "backb",
      dataset: backAct ? { nav: "", act: backAct } : { nav: "" },
    }, "‹ ", el("span", { doc, text: backLabel })),
    el("h2", { doc, text: title ?? "" }),
    (meta !== undefined || metaId) ? el("span", { doc, id: metaId, className: metaClasses, text: meta ?? "" }) : null,
  );
}

export function keyLegend(items = STANDARD_LEGEND, { doc } = {}) {
  return el("footer", { doc, className: "legend" },
    items.map(item => el("span", { doc },
      ...item.keys.map(k => el("kbd", { doc, text: k })),
      " " + item.label,
    )),
  );
}

export function splitLayout({
  header = null, left = [], right = [], className = "",
  leftClass = "", rightClass = "", leftTag = "section", rightTag = "section", doc,
} = {}) {
  const splitClasses = ["page-split", className].filter(Boolean).join(" ");
  const leftClasses = ["page-col", "page-col-main", leftClass].filter(Boolean).join(" ");
  const rightClasses = ["page-col", "page-col-side", rightClass].filter(Boolean).join(" ");
  return el("div", { doc, className: splitClasses },
    header,
    el(leftTag, { doc, className: leftClasses }, left),
    el(rightTag, { doc, className: rightClasses }, right),
  );
}

export function stackLayout({ children = [], className = "", doc } = {}) {
  const classes = ["page-stack", className].filter(Boolean).join(" ");
  return el("div", { doc, className: classes }, children);
}

// Keep the host's page factory when present. A DOM-only controller can mount
// the same page under #ui and share the existing .page / .on transitions.
function mountPage(menus, id, doc = menus.root?.ownerDocument) {
  if (menus._page) return menus._page(id, "");
  const page = el("section", { doc, id: "pg-" + id, className: "page" });
  menus.pages[id] = page;
  menus.root.append(page);
  return page;
}

export function pageShell({
  menus, id, title, meta, metaId, metaClass, backAct, body, legend, doc,
} = {}) {
  const page = mountPage(menus, id, doc);
  const ownerDoc = doc ?? page.ownerDocument ?? globalThis.document;
  const parts = [
    topBar({ title, backAct, meta, metaId, metaClass, doc: ownerDoc }),
    body,
    legend ? keyLegend(legend, { doc: ownerDoc }) : null,
  ].filter(Boolean);
  page.append(...parts);
  return page;
}

export function modalDialog({
  id, title, titleId, message, actions = [], className = "",
  dialogClassName = "", onClose, doc = globalThis.document,
} = {}) {
  const resolvedTitleId = titleId ?? (id ? `${id}-title` : undefined);
  let closed = false;
  let overlay;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay?.remove?.();
    onClose?.();
  };
  const actionNodes = actions.map(item => {
    if (item?.href) {
      return el("a", {
        doc,
        className: ["nv", item.primary ? "primary" : "", item.className || ""].filter(Boolean).join(" "),
        href: item.href, target: item.target, rel: item.rel, text: item.label,
        on: item.onClick ? { click: ev => item.onClick(ev, close) } : undefined,
      });
    }
    return actionButton({
      doc,
      label: item.label,
      variant: item.primary ? "primary" : item.variant ?? "default",
      nav: false,
      className: item.className,
      onClick: ev => {
        if (item.onClick) item.onClick(ev, close);
        else close();
      },
    });
  });

  const dialog = el("section", {
    doc,
    className: ["gh-modal-dialog", dialogClassName].filter(Boolean).join(" "),
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": resolvedTitleId,
  },
    el("h2", { doc, id: resolvedTitleId, text: title ?? "" }),
    el("p", { doc, text: message ?? "" }),
    el("div", { doc, className: "gh-modal-actions bilibili-login-actions" }, actionNodes),
  );

  overlay = el("div", {
    doc,
    id,
    className: ["gh-modal-overlay", className].filter(Boolean).join(" "),
    on: {
      click: event => { if (event.target === overlay) close(); },
      keydown: event => { if (event.key === "Escape") close(); },
    },
  }, dialog);

  return { overlay, dialog, actions: actionNodes, close };
}
