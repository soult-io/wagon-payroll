/**
 * PAY-316 PR 2 — payroll-calc-auditor test helper: shows a page of the web app
 * in the server suite. Test-only; the implementer may not edit this file.
 *
 * The web app has no test runner and there is no DOM library. So Vite loads the
 * real page with all its own components and libs, Vue renders it into a small
 * tree of plain objects, and only four things are replaced: the PrimeVue
 * components (plain elements with the same props and slots; since PAY-317 also
 * radio buttons, checkboxes and date fields), the router, toasts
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
  /** Of a radio button or checkbox. */
  checked = false;
  private readonly listeners: Record<string, ((e: unknown) => unknown)[]> = {};
  constructor(
    /** Lower-case tag; "#text" and "#comment" for the others. */
    readonly tag: string,
    public value = "",
    private readonly onFocus: (el: El) => void = () => {},
  ) {}
  addEventListener(type: string, listener: (e: unknown) => unknown): void {
    this.listeners[type] = [...(this.listeners[type] ?? []), listener];
  }
  removeEventListener(type: string, listener: (e: unknown) => unknown): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== listener);
  }
  /** What the page does on an event of this element. */
  handlers(type: string): ((e: unknown) => unknown)[] {
    const prop = this.props[`on${type[0]?.toUpperCase()}${type.slice(1)}`];
    return [
      ...([prop ?? []].flat() as ((e: unknown) => unknown)[]),
      ...(this.listeners[type] ?? []),
    ];
  }
  getRootNode(): null {
    return null;
  }
  /** As a browser's element: Vue doesn't wrap it when a page keeps it in a ref. */
  get [Symbol.toStringTag](): string {
    return "Element";
  }
  focus(): void {
    this.onFocus(this);
  }
  scrollIntoView(): void {}
  /** As in a browser: nothing is drawn of an element that is hidden, or is inside a hidden one. */
  getClientRects(): object[] {
    for (let e: El | null = this; e; e = e.parent) if (e.style.display === "none") return [];
    return [{}];
  }
}

/** The element with this id, also a hidden one, as `document` finds it. */
function anyById(el: El, id: string): El | null {
  if (el.props.id === id) return el;
  for (const c of el.children) {
    const found = anyById(c, id);
    if (found) return found;
  }
  return null;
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
  const { h, Comment, Fragment, getCurrentInstance, nextTick, onMounted, watch } = vue;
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
  /** The attributes that `pt` puts on one part of a component. */
  const part = (p: Record<string, unknown>, ...names: string[]): Record<string, unknown> => {
    let at = p.pt as Record<string, unknown> | undefined;
    for (const name of names) at = at?.[name] as Record<string, unknown> | undefined;
    return at ?? {};
  };
  type Emit = (event: string, value?: unknown) => void;
  type Context = { emit: Emit; slots: Slots; attrs: Record<string, unknown> };
  /** A radio button or checkbox; `value` is what it gives when it is selected. */
  const choice = (type: "radio" | "checkbox") => ({
    props: ["modelValue", "value", "binary", "inputId", "name", "disabled", "invalid", "pt"],
    emits: ["update:modelValue", "change"],
    setup: (p: Record<string, unknown>, { emit }: Context) => {
      const on = () => (type === "radio" ? p.modelValue === p.value : p.modelValue === true);
      return () =>
        h("input", {
          type,
          id: p.inputId,
          name: p.name,
          checked: on(),
          disabled: p.disabled,
          onChange: () => emit("update:modelValue", type === "radio" ? p.value : !on()),
          ...part(p, "input"),
        });
    },
  });
  const isoDay = (d: unknown): string =>
    d instanceof Date
      ? [d.getFullYear(), d.getMonth() + 1, d.getDate()]
          .map((n) => String(n).padStart(2, "0"))
          .join("-")
      : "";
  /** As PrimeVue 4.5: a typed day outside minDate and maxDate, or no day, doesn't reach the model. */
  const datePicker = {
    inheritAttrs: false,
    props: ["modelValue", "inputId", "minDate", "maxDate", "disabled", "invalid", "pt"],
    emits: ["update:modelValue", "input", "blur"],
    setup: (p: Record<string, unknown>, { emit, attrs }: Context) => {
      type Typed = { target: { value: string } };
      const onInput = (e: Typed) => {
        const typed = e.target.value.trim();
        const day = new Date(`${typed}T00:00:00`);
        const [min, max] = [isoDay(p.minDate), isoDay(p.maxDate)];
        if (typed === "") emit("update:modelValue", null);
        else if (isoDay(day) === typed && typed >= min && (max === "" || typed <= max))
          emit("update:modelValue", day);
        emit("input", e);
      };
      const onBlur = (e: Typed) => {
        emit("blur", { originalEvent: e, value: e.target.value });
        e.target.value = isoDay(p.modelValue);
      };
      const own = { id: p.inputId, disabled: p.disabled, onInput, onBlur };
      return () => h("span", attrs, [h("input", { ...own, ...part(p, "pcInputText", "root") })]);
    },
  };
  const dialog = {
    props: ["visible", "header", "closable", "closeOnEscape", "pt"],
    emits: ["update:visible", "show", "hide", "after-hide"],
    setup: (p: Record<string, unknown>, { emit, slots }: Context) => {
      const self = getCurrentInstance();
      const opened = async () => {
        await nextTick();
        const root = self?.proxy?.$el as unknown as El;
        all(root, (e) => "autofocus" in e.props && e.props.autofocus !== false)[0]?.focus();
        emit("show");
      };
      onMounted(() => (p.visible ? opened() : undefined));
      watch(
        () => p.visible,
        async (visible) => {
          if (visible) return opened();
          await nextTick();
          emit("hide");
          emit("after-hide");
        },
      );
      return () =>
        p.visible
          ? h(
              "div",
              {
                role: "dialog",
                "aria-label": p.header,
                closable: p.closable ?? true,
                closeOnEscape: p.closeOnEscape ?? true,
                /** Escape or the close icon. */
                onDismiss: () => emit("update:visible", false),
                ...part(p, "root"),
              },
              [
                (slots.header?.() ?? p.header) as never,
                slots.default?.(),
                slots.footer?.(),
              ] as never,
            )
          : null;
    },
  };
  return {
    column: Column,
    button: define(
      ["label", "icon", "severity", "text", "size", "loading", "outlined", "disabled", "as"],
      (p, s) =>
        h(
          (p.as as string) ?? "button",
          {
            severity: p.severity,
            outlined: p.outlined,
            icon: p.icon,
            disabled: p.loading || p.disabled,
          },
          [p.label as string, s.default?.() as never],
        ),
    ),
    radiobutton: choice("radio"),
    checkbox: choice("checkbox"),
    datepicker: datePicker,
    tag: define(["value", "icon", "severity"], (p, s) =>
      h("span", { tag: true, severity: p.severity }, [p.value as string, s.default?.() as never]),
    ),
    message: define(["severity", "closable", "pt"], (p, s) =>
      h(
        "div",
        { severity: p.severity, closable: p.closable, ...part(p, "root") },
        s.default?.() as never,
      ),
    ),
    dialog,
    skeleton: define([], () => h("div", { skeleton: true })),
    inputtext: {
      ...field,
      setup: (p: Record<string, unknown>, c: { emit: (e: string, v: string) => void }) => () =>
        h("input", {
          value: p.modelValue,
          onInput: (v: string | { target: { value: string } }) =>
            c.emit("update:modelValue", typeof v === "string" ? v : v.target.value),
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
  /** Send an event to an element, as the browser does; nothing is waited for. */
  fire(el: El, type: string): void;
  /** Draw what is new, also while a request has no answer yet. */
  draw(): Promise<void>;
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
      getElementById: (id: string) => anyById(root, id),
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
        for (const child of el.children) child.parent = el;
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
        if (el.tag === "input" && key === "value") el.value = String(next ?? "");
        if (key === "checked") el.checked = next === true;
        if (next === null || next === undefined) delete el.props[key];
        else el.props[key] = next;
      },
    });
    const problems: unknown[] = [];
    const app = createApp((await loader.load(file)) as never);
    app.config.errorHandler = (err) => problems.push(err);
    app.config.warnHandler = () => {};
    const event = (el: El) => ({
      preventDefault() {},
      stopPropagation() {},
      currentTarget: el,
      target: el,
    });
    async function draw(): Promise<void> {
      for (let i = 0; i < 3; i++) {
        await new Promise((done) => setImmediate(done));
        await vue.nextTick();
      }
      if (problems.length > 0) throw problems[0];
    }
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
      draw,
      fire: (el, type) => {
        if (el.props.disabled) throw new Error(`"${text(el)}" is disabled`);
        for (const f of el.handlers(type)) f(event(el));
      },
      type: async (el, value) => {
        const input = el?.props.onInput as ((v: string) => void) | undefined;
        if (!input) throw new Error("there is no field to type in");
        input(value);
        await settle();
      },
      press: async (el) => {
        if (el === undefined) throw new Error("there is nothing to select");
        if (el.props.disabled) throw new Error(`"${text(el)}" is disabled`);
        const click = el.handlers("click");
        if (click.length === 0) throw new Error(`"${text(el)}" does nothing when selected`);
        await Promise.all(click.map((f) => f(event(el))));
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
