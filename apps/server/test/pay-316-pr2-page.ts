/**
 * PAY-316 PR 2 — payroll-calc-auditor test helper: shows a page of the web app
 * in the server suite. Test-only; the implementer may not edit this file.
 *
 * The web app has no test runner and there is no DOM library. So Vite loads the
 * real page with all its own components and libs, Vue renders it into a small
 * tree of plain objects, and only four things are replaced: the PrimeVue
 * components (plain elements with the same props and slots), the router, toasts
 * and confirmations (recorded), and `fetch` (a function of the test). What a
 * test reads is what the page shows. Layout, colours and sizes are not covered.
 */

import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { vi } from "vitest";
import { ROOT } from "./pay-222-harness.js";

const WEB = resolve(ROOT, "apps/web");
const fromWeb = createRequire(join(WEB, "package.json"));

// ------------------------------------------------------------------ the tree

export class El {
  props: Record<string, unknown> = {};
  children: El[] = [];
  parent: El | null = null;
  style: Record<string, unknown> = {};
  constructor(
    /** Lower-case tag; "#text" and "#comment" for the others. */
    readonly tag: string,
    public value = "",
    private readonly onFocus: (el: El) => void = () => {},
  ) {}
  addEventListener(): void {}
  removeEventListener(): void {}
  focus(): void {
    this.onFocus(this);
  }
  scrollIntoView(): void {}
}

/** Every element under `el`, itself first, in page order; nothing inside a hidden one. */
export function all(el: El, test: (e: El) => boolean = () => true): El[] {
  if (el.style.display === "none") return [];
  return [...(test(el) ? [el] : []), ...el.children.flatMap((c) => all(c, test))];
}
const BLOCK = /^(p|li|ul|ol|h\d|div|section|td|th|tr|table|header|button|small|label)$/;
function raw(el: El): string {
  if (el.tag === "#text") return el.value;
  if (el.tag === "#comment" || el.style.display === "none") return "";
  const inside = el.children.map(raw).join("");
  // Tags, and what a style or class puts on its own line, are apart from their neighbours.
  const looks = JSON.stringify([el.props.style, el.props.class]);
  const apart = BLOCK.test(el.tag) || el.props.tag === true || /\bblock\b/.test(looks);
  return apart ? ` ${inside} ` : inside;
}
/** What a reader sees of `el`, with single spaces. */
export const text = (el: El | undefined): string =>
  el === undefined ? "" : raw(el).replace(/\s+/g, " ").trim();
export const byTag = (el: El, tag: string): El[] => all(el, (e) => e.tag === tag);
export const byId = (el: El, id: string): El | undefined => all(el, (e) => e.props.id === id)[0];
export const byTestId = (el: El, id: string): El | undefined =>
  all(el, (e) => e.props["data-testid"] === id)[0];
/** Buttons and links whose visible text is `label`. */
export const pressable = (el: El, label: string): El[] =>
  all(el, (e) => (e.tag === "button" || e.tag === "a") && text(e) === label);

// ------------------------------------------------------------------ the stand-ins

type Vue = typeof import("vue");
interface Slots {
  [name: string]: ((scope?: unknown) => unknown) | undefined;
}

/** The PrimeVue components as plain elements; one not listed shows its slots. */
function primeVue(vue: Vue): Record<string, unknown> {
  const { h, Comment, Fragment } = vue;
  const define = (
    props: string[],
    render: (p: Record<string, unknown>, slots: Slots) => unknown,
    emits: string[] = [],
  ) => ({
    props,
    emits,
    setup: (p: object, c: { slots: Slots }) => () => render(p as never, c.slots),
  });
  const Column = define(["field", "header", "style"], () => null);
  type Node = { type: unknown; children: unknown; props: Record<string, unknown> | null };
  const flat = (nodes: Node[]): Node[] =>
    nodes.flatMap((n) => {
      if (n.type === Fragment) return flat(n.children as Node[]);
      return n.type === Comment ? [] : [n];
    });
  const field = define(["modelValue", "invalid"], () => h("input"), ["update:modelValue"]);
  return {
    column: Column,
    button: define(["label", "icon", "severity", "text", "size", "loading", "outlined"], (p, s) =>
      h("button", { severity: p.severity }, [p.label as string, s.default?.() as never]),
    ),
    tag: define(["value", "icon", "severity"], (p, s) =>
      h("span", { tag: true, severity: p.severity }, [p.value as string, s.default?.() as never]),
    ),
    message: define(["severity", "closable"], (p, s) =>
      h("div", { severity: p.severity, closable: p.closable }, s.default?.() as never),
    ),
    dialog: define(["visible", "header"], (p, s) =>
      p.visible
        ? h("div", { role: "dialog" }, [
            (s.header?.() ?? p.header) as never,
            s.default?.() as never,
            s.footer?.() as never,
          ])
        : null,
    ),
    skeleton: define([], () => h("div", { skeleton: true })),
    inputtext: {
      ...field,
      setup: (p: Record<string, unknown>, c: { emit: (e: string, v: string) => void }) => () =>
        h("input", {
          value: p.modelValue,
          onInput: (v: string) => c.emit("update:modelValue", v),
        }),
    },
    confirmdialog: define(["group"], () => null),
    datatable: define(["value", "dataKey"], (p, s) => {
      const columns = flat((s.default?.() ?? []) as Node[]);
      const rows = (p.value ?? []) as Record<string, unknown>[];
      const cell = (c: Node, data: Record<string, unknown>) => {
        const body = (c.children as Slots | null)?.body;
        return body ? body({ data }) : String(data[String(c.props?.field)] ?? "");
      };
      return h("table", {}, [
        h(
          "tr",
          { head: true },
          columns.map((c) => h("th", { style: c.props?.style }, String(c.props?.header ?? ""))),
        ),
        ...(rows.length === 0 ? [h("tr", {}, [h("td", {}, s.empty?.() as never)])] : []),
        ...rows.map((data) =>
          h(
            "tr",
            { row: true },
            columns.map((c) => h("td", {}, [cell(c, data) as never])),
          ),
        ),
      ]);
    }),
    other: define([], (_p, s) => h("div", {}, Object.values(s).map((f) => f?.({})) as never)),
  };
}

export interface Toast {
  severity: string;
  summary: string;
  detail?: string;
  life?: number;
}
interface Confirm {
  message?: string;
  header?: string;
  accept?: () => unknown;
}
interface Shared {
  pv: Record<string, unknown>;
  toast: { add: (t: Toast) => void };
  confirm: { require: (c: Confirm) => void };
  route: { params: Record<string, string>; query: Record<string, string> };
  router: Record<string, () => Promise<void>>;
}
const KEY = "__pay316page";

// ------------------------------------------------------------------ loading a page

interface Loader {
  vue: Vue;
  load(file: string): Promise<unknown>;
  close(): Promise<void>;
}

async function openLoader(): Promise<Loader> {
  const load = (name: string) => import(pathToFileURL(fromWeb.resolve(name)).href);
  const { createServer } = (await load("vite")) as typeof import("vite");
  const sfc = (await load("vue/compiler-sfc")) as typeof import("vue/compiler-sfc");
  // The page's own copy of Vue: hooks work only when the renderer is the same one.
  const vue = (await import(
    pathToFileURL(join(WEB, "node_modules/vue/index.mjs")).href
  )) as unknown as Vue;
  const g = `globalThis.${KEY}`;
  const server = await createServer({
    root: WEB,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    cacheDir: mkdtempSync(join(tmpdir(), "pay316-vite-")),
    optimizeDeps: { noDiscovery: true },
    // Else Node loads the real ones and no plugin is asked.
    ssr: { noExternal: [/^primevue/, "vue-router"] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    plugins: [
      {
        name: "pay316-stand-ins",
        enforce: "pre",
        resolveId: (id: string) =>
          id.startsWith("primevue/") || id === "vue-router" ? `\0pay316:${id}` : undefined,
        load(id: string) {
          if (!id.startsWith("\0pay316:")) return undefined;
          const name = id.slice("\0pay316:".length);
          if (name === "vue-router")
            return `export const useRoute = () => ${g}.route; export const useRouter = () => ${g}.router;
              export const RouterLink = ${g}.pv.other;`;
          if (name === "primevue/usetoast") return `export const useToast = () => ${g}.toast;`;
          if (name === "primevue/useconfirm")
            return `export const useConfirm = () => ${g}.confirm;`;
          return `export default ${g}.pv[${JSON.stringify(name.slice("primevue/".length))}] ?? ${g}.pv.other;`;
        },
        transform(code: string, id: string) {
          if (!id.endsWith(".vue")) return undefined;
          const { descriptor, errors } = sfc.parse(code, { filename: id });
          if (errors.length > 0) throw errors[0];
          const { content } = sfc.compileScript(descriptor, {
            id: "pay316",
            inlineTemplate: true,
            templateOptions: { compilerOptions: { hoistStatic: false } },
          });
          const { outputText } = ts.transpileModule(content, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
            },
          });
          return { code: outputText, map: null };
        },
      },
    ],
  });
  return {
    vue,
    load: async (file) => ((await server.ssrLoadModule(file)) as { default: unknown }).default,
    close: () => server.close(),
  };
}

// ------------------------------------------------------------------ showing it

export type Fetch = (
  path: string,
  init: { method: string; body?: string },
) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown };

export interface Page {
  root: El;
  toasts: Toast[];
  confirms: Confirm[];
  /** The element that has the focus. */
  focused(): El | null;
  /** Select a button or link, and wait until the page has settled. */
  press(el: El | undefined): Promise<void>;
  type(el: El | undefined, value: string): Promise<void>;
  settle(): Promise<void>;
}

export interface Pages {
  show(
    file: string,
    opts: { fetch: Fetch; params?: Record<string, string>; settled?: boolean },
  ): Promise<Page>;
  close(): Promise<void>;
}

/** Once per test file; closing takes the globals away again. */
export async function openPages(): Promise<Pages> {
  const loader = await openLoader();
  const { vue } = loader;
  const pv = primeVue(vue);
  let unmount = () => {};
  async function show(
    file: string,
    { fetch, params = {}, settled = true }: Parameters<Pages["show"]>[1],
  ): Promise<Page> {
    unmount();
    const toasts: Toast[] = [];
    const confirms: Confirm[] = [];
    let focused: El | null = null;
    const root = new El("root");
    const make = (tag: string, value = "") =>
      new El(tag, value, (el) => {
        focused = el;
      });
    (globalThis as unknown as Record<string, Shared>)[KEY] = {
      pv,
      toast: { add: (t) => toasts.push(t) },
      confirm: { require: (c) => confirms.push(c) },
      route: { params, query: {} },
      router: { push: async () => {}, replace: async () => {} },
    };
    let open = 0;
    vi.stubGlobal("fetch", async (path: string, init: { method: string; body?: string }) => {
      open += 1;
      try {
        const { status, body } = await fetch(path, init);
        return new Response(status === 204 ? null : JSON.stringify(body), { status });
      } finally {
        open -= 1;
      }
    });
    vi.stubGlobal("document", {
      getElementById: (id: string) => byId(root, id) ?? null,
      querySelector: (q: string) => (q.startsWith("#") ? (byId(root, q.slice(1)) ?? null) : null),
      get activeElement() {
        return focused;
      },
    });
    const remove = (el: El) => {
      if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el);
      el.parent = null;
    };
    const { createApp } = vue.createRenderer<El, El>({
      createElement: (tag) => make(tag),
      createText: (value) => make("#text", value),
      createComment: (value) => make("#comment", value),
      setText: (el, value) => {
        el.value = value;
      },
      setElementText: (el, value) => {
        el.children = value === "" ? [] : [make("#text", value)];
      },
      insert: (el, parent, anchor) => {
        remove(el);
        const at = anchor ? parent.children.indexOf(anchor) : parent.children.length;
        parent.children.splice(at, 0, el);
        el.parent = parent;
      },
      remove,
      parentNode: (el) => el.parent,
      nextSibling: (el) => el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
      patchProp: (el, key, _prev, next) => {
        if (next === null || next === undefined) delete el.props[key];
        else el.props[key] = next;
      },
    });
    const problems: unknown[] = [];
    const app = createApp((await loader.load(file)) as never);
    app.config.errorHandler = (err) => problems.push(err);
    app.config.warnHandler = () => {};
    async function settle(): Promise<void> {
      // Quiet for a few rounds of the event loop: no request open, nothing left to draw.
      for (let quiet = 0; quiet < 3; quiet = open > 0 ? 0 : quiet + 1) {
        await new Promise((done) => setImmediate(done));
        await vue.nextTick();
      }
      if (problems.length > 0) throw problems[0];
    }
    app.mount(root);
    unmount = () => {
      app.unmount();
      unmount = () => {};
    };
    if (settled) await settle();
    return {
      root,
      toasts,
      confirms,
      focused: () => focused,
      settle,
      type: async (el, value) => {
        const input = el?.props.onInput as ((v: string) => void) | undefined;
        if (!input) throw new Error("there is no field to type in");
        input(value);
        await settle();
      },
      press: async (el) => {
        if (el === undefined) throw new Error("there is nothing to select");
        const event = { preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el };
        const click = [el.props.onClick ?? []].flat() as ((e: unknown) => unknown)[];
        if (click.length === 0) throw new Error(`"${text(el)}" does nothing when selected`);
        await Promise.all(click.map((f) => f(event)));
        await settle();
      },
    };
  }
  return {
    show,
    close: async () => {
      unmount();
      vi.unstubAllGlobals();
      await loader.close();
    },
  };
}
