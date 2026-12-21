import type { MediaShelfItem, ShelfCategory, ShelfStatus } from "./lib/types.ts";

export interface MediaShelfIslandLabels {
  readonly categories: Record<ShelfCategory, string>;
  readonly statuses: Record<ShelfStatus, string>;
  readonly emptyPublic: string;
  readonly prevPage: string;
  readonly nextPage: string;
  readonly pageInfoTemplate: string;
  readonly progressFmtTemplate: string;
  readonly progressOnlyTemplate: string;
  readonly ratingStarsTemplate: string;
  readonly externalLinkLabel: string;
}

export interface MediaShelfIslandProps {
  readonly category?: ShelfCategory | "";
  readonly status?: ShelfStatus | "";
  readonly page?: number;
  readonly pageSize?: number;
  readonly basePath?: string;
  readonly labels: MediaShelfIslandLabels;
}

interface ShelfApiResponse {
  readonly items: readonly MediaShelfItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

interface ShelfState {
  category: string;
  status: string;
  page: number;
  pageSize: number;
}

const PAGE_PATH_RE = /\/shelf\/page\/(\d+)\/?$/;

function safeHttpUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

function fmt(tpl: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), tpl);
}

function buildHref(basePath: string, st: Pick<ShelfState, "category" | "status" | "page">): string {
  const safePage = st.page > 1 ? Math.trunc(st.page) : 1;
  if (!st.category && !st.status) return safePage > 1 ? `${basePath}/page/${safePage}` : basePath;
  const sp = new URLSearchParams();
  if (st.category) sp.set("category", st.category);
  if (st.status) sp.set("status", st.status);
  if (safePage > 1) sp.set("page", String(safePage));
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function add(parent: HTMLElement, ...children: Array<Node | null | false | undefined>): void {
  for (const child of children) if (child) parent.appendChild(child);
}

function extLink(href: string, text: string, className?: string): HTMLAnchorElement {
  const a = el("a", className, text);
  return Object.assign(a, { href, target: "_blank", rel: "noopener noreferrer" });
}

function renderCard(item: MediaShelfItem, labels: MediaShelfIslandLabels): HTMLElement {
  const article = el("article", "rin-shelf-card");
  article.setAttribute("data-shelf-card", "");
  const cover = el("div", "rin-shelf-cover");
  const coverUrl = safeHttpUrl(item.coverUrl);
  if (coverUrl) {
    const img = el("img");
    Object.assign(img, {
      src: coverUrl,
      alt: item.title,
      loading: "lazy",
      decoding: "async",
      referrerPolicy: "no-referrer",
    });
    cover.appendChild(img);
  } else {
    const fb = el(
      "span",
      "rin-shelf-cover-fallback",
      item.title.trim() ? Array.from(item.title.trim())[0]!.toUpperCase() : "·",
    );
    fb.setAttribute("aria-hidden", "true");
    cover.appendChild(fb);
  }

  const body = el("div", "rin-shelf-body");
  const head = el("div", "rin-shelf-head");
  const externalUrl = safeHttpUrl(item.externalUrl);
  const titleEl = el("h2", "rin-shelf-title");
  if (externalUrl) {
    const link = extLink(externalUrl, item.title, "rin-shelf-title-link");
    const icon = el("span", "rin-shelf-title-icon", "↗");
    icon.setAttribute("aria-hidden", "true");
    link.appendChild(icon);
    titleEl.appendChild(link);
  } else {
    titleEl.textContent = item.title;
  }
  const metaPill = el("div", "rin-shelf-meta-pill");
  add(
    metaPill,
    el("span", "rin-shelf-meta-cat", labels.categories[item.category] ?? item.category),
    el("span", `rin-shelf-status is-${item.status}`, labels.statuses[item.status] ?? item.status),
  );
  add(head, titleEl, metaPill);
  body.appendChild(head);

  const rating = Math.max(0, Math.min(5, Math.trunc(item.rating)));
  const progressText =
    item.totalProgress > 0
      ? fmt(labels.progressFmtTemplate, { progress: item.progress, total: item.totalProgress })
      : item.progress > 0
        ? fmt(labels.progressOnlyTemplate, { progress: item.progress })
        : "";
  if (rating > 0 || progressText) {
    const metrics = el("div", "rin-shelf-metrics");
    if (rating > 0) {
      const stars = el("div", "rin-shelf-stars");
      stars.setAttribute("aria-label", fmt(labels.ratingStarsTemplate, { count: item.rating }));
      const filled = el("span", "rin-shelf-stars-filled", "★".repeat(rating));
      filled.setAttribute("aria-hidden", "true");
      stars.appendChild(filled);
      if (rating < 5) {
        const empty = el("span", "rin-shelf-stars-empty", "☆".repeat(5 - rating));
        empty.setAttribute("aria-hidden", "true");
        stars.appendChild(empty);
      }
      metrics.appendChild(stars);
    }
    if (progressText) {
      const wrap = el("div", "rin-shelf-progress");
      if (item.totalProgress > 0) {
        const track = el("div", "rin-shelf-progress-track");
        const bar = el("div", "rin-shelf-progress-bar");
        bar.style.width = `${Math.min(100, Math.round((item.progress / item.totalProgress) * 100))}%`;
        track.appendChild(bar);
        wrap.appendChild(track);
      }
      wrap.appendChild(el("span", "rin-shelf-progress-text", progressText));
      metrics.appendChild(wrap);
    }
    body.appendChild(metrics);
  }
  if (item.note) body.appendChild(el("p", "rin-shelf-note", item.note));
  add(article, cover, body);
  return article;
}

function syncPills(container: HTMLElement, basePath: string, st: ShelfState): void {
  const apply = (sel: string, attr: string, cur: string, isCat: boolean) => {
    for (const a of container.querySelectorAll<HTMLAnchorElement>(sel)) {
      const val = a.getAttribute(attr) ?? "";
      const active = val === cur;
      a.classList.toggle("is-active", active);
      if (active) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
      a.href = buildHref(basePath, {
        category: isCat ? val : st.category,
        status: isCat ? st.status : val,
        page: 1,
      });
    }
  };
  apply("[data-shelf-category]", "data-shelf-category", st.category, true);
  apply("[data-shelf-status]", "data-shelf-status", st.status, false);
}

function renderPagination(
  target: HTMLElement,
  basePath: string,
  st: ShelfState,
  total: number,
  labels: MediaShelfIslandLabels,
): void {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, st.pageSize)));
  if (totalPages <= 1) {
    target.hidden = true;
    target.replaceChildren();
    return;
  }
  const row = el("div", "rin-shelf-pagination-bar");
  const link = (label: string, p: number, rel: string, cls: string) => {
    const a = el("a", `rin-shelf-pill ${cls}`, label);
    Object.assign(a, { href: buildHref(basePath, { ...st, page: p }), rel });
    a.setAttribute("data-shelf-page-link", String(p));
    return a;
  };
  const info = el(
    "span",
    "rin-text rin-shelf-page-info",
    fmt(labels.pageInfoTemplate, { page: st.page, totalPages }),
  );
  Object.assign(info.dataset, { size: "xs", tone: "muted" });
  add(
    row,
    st.page > 1 && link(labels.prevPage, st.page - 1, "prev", "rin-shelf-page-prev"),
    info,
    st.page < totalPages && link(labels.nextPage, st.page + 1, "next", "rin-shelf-page-next"),
  );
  target.hidden = false;
  target.replaceChildren(row);
}

export async function mountMediaShelfIsland(
  root: HTMLElement,
  props: MediaShelfIslandProps,
): Promise<void> {
  const pageEl =
    root.closest<HTMLElement>("[data-shelf-page]") ??
    document.querySelector<HTMLElement>("[data-shelf-page]");
  if (!pageEl || pageEl.dataset.shelfBound === "1") return;
  const resultsEl = pageEl.querySelector<HTMLElement>("[data-shelf-results]");
  const paginationEl = pageEl.querySelector<HTMLElement>("[data-shelf-pagination]");
  if (!resultsEl || !paginationEl) return;

  pageEl.dataset.shelfBound = "1";
  const basePath = (props.basePath || "/shelf").replace(/\/+$/, "") || "/shelf";
  const state: ShelfState = {
    category: props.category ?? "",
    status: props.status ?? "",
    page: Math.max(1, Math.trunc(props.page ?? 1)),
    pageSize: Math.max(1, Math.min(60, Math.trunc(props.pageSize ?? 24))),
  };
  let activeCtrl: AbortController | null = null;

  async function navigate(
    next: ShelfState,
    pushHistory: boolean,
    fallbackHref: string,
  ): Promise<void> {
    activeCtrl?.abort();
    const ctrl = new AbortController();
    activeCtrl = ctrl;
    resultsEl!.dataset.shelfLoading = "true";
    const sp = new URLSearchParams({ page: String(next.page), pageSize: String(next.pageSize) });
    if (next.category) sp.set("category", next.category);
    if (next.status) sp.set("status", next.status);
    try {
      const res = await fetch(`/api/v1/media-shelf/items?${sp.toString()}`, {
        signal: ctrl.signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ShelfApiResponse;
      if (ctrl.signal.aborted) return;
      state.category = next.category;
      state.status = next.status;
      state.page = Math.max(1, Number(data.page) || next.page);
      state.pageSize = Math.max(1, Math.min(60, Number(data.pageSize) || next.pageSize));
      syncPills(pageEl!, basePath, state);
      if (!Array.isArray(data.items) || data.items.length === 0) {
        const empty = el("div", "rin-shelf-empty");
        empty.setAttribute("data-shelf-empty", "");
        const msg = el("span", "rin-text", props.labels.emptyPublic);
        Object.assign(msg.dataset, { size: "sm", tone: "muted" });
        empty.appendChild(msg);
        resultsEl!.replaceChildren(empty);
      } else {
        const grid = el("div", "rin-shelf-grid");
        grid.setAttribute("data-shelf-grid", "");
        for (const item of data.items) grid.appendChild(renderCard(item, props.labels));
        resultsEl!.replaceChildren(grid);
      }
      renderPagination(paginationEl!, basePath, state, Number(data.total) || 0, props.labels);
      if (pushHistory) window.history.pushState({ ...state }, "", buildHref(basePath, state));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (pushHistory) window.location.assign(fallbackHref);
    } finally {
      if (activeCtrl === ctrl) {
        activeCtrl = null;
        delete resultsEl!.dataset.shelfLoading;
      }
    }
  }

  pageEl.addEventListener("click", (ev) => {
    if (
      ev.defaultPrevented ||
      ev.button !== 0 ||
      ev.metaKey ||
      ev.ctrlKey ||
      ev.shiftKey ||
      ev.altKey
    )
      return;
    const t = ev.target as HTMLElement | null;
    const cat = t?.closest<HTMLAnchorElement>("[data-shelf-category]");
    if (cat && pageEl.contains(cat)) {
      ev.preventDefault();
      void navigate(
        { ...state, category: cat.getAttribute("data-shelf-category") ?? "", page: 1 },
        true,
        cat.href,
      );
      return;
    }
    const st = t?.closest<HTMLAnchorElement>("[data-shelf-status]");
    if (st && pageEl.contains(st)) {
      ev.preventDefault();
      void navigate(
        { ...state, status: st.getAttribute("data-shelf-status") ?? "", page: 1 },
        true,
        st.href,
      );
      return;
    }
    const pg = t?.closest<HTMLAnchorElement>("[data-shelf-page-link]");
    const p = pg ? Number(pg.getAttribute("data-shelf-page-link")) : NaN;
    if (pg && pageEl.contains(pg) && Number.isFinite(p) && p >= 1) {
      ev.preventDefault();
      void navigate({ ...state, page: Math.trunc(p) }, true, pg.href);
    }
  });

  window.addEventListener("popstate", () => {
    const url = new URL(window.location.href);
    const m = url.pathname.match(PAGE_PATH_RE);
    const rawPage = Number(m?.[1] ?? url.searchParams.get("page") ?? 1);
    void navigate(
      {
        category: url.searchParams.get("category") ?? "",
        status: url.searchParams.get("status") ?? "",
        page: Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1,
        pageSize: state.pageSize,
      },
      false,
      window.location.href,
    );
  });
}

export const mount = mountMediaShelfIsland;
export default mountMediaShelfIsland;
