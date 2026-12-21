import { OpenTui, OpenTuiSubscription } from "@effect/ui-opentui";
import { Effect, FileSystem, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { homedir } from "node:os";
import * as path from "node:path";
import { black, blue, cyan, gray, red, white, yellow } from "./colors.ts";

const directoryEntry = Schema.Struct({ name: Schema.String, directory: Schema.Boolean });
const graphemes = new Intl.Segmenter();

function shortenLabel(label: string, width: number): string {
  if (Bun.stringWidth(label) <= width) return label;
  if (width <= 1) return "…";
  const parts = Array.from(graphemes.segment(label), ({ segment }) => ({ segment, cells: Bun.stringWidth(segment) }));
  let suffix = "";
  let remaining = width - 1;
  const prefixBudget = Math.floor(remaining / 3);
  for (let part = parts.at(-1); part && remaining - part.cells >= prefixBudget; part = parts.at(-1)) {
    parts.pop();
    suffix = part.segment + suffix;
    remaining -= part.cells;
  }
  let prefix = "";
  for (const part of parts) {
    if (part.cells > remaining) break;
    prefix += part.segment;
    remaining -= part.cells;
  }
  return `${prefix}…${suffix}`;
}

const messages = UiSchema.TaggedEnum({
  LoadedDirectory: { directory: Schema.String, entries: Schema.Array(directoryEntry), error: Schema.String },
  HighlightedEntry: { index: Schema.Int },
  ChoseEntry: { index: Schema.Int },
  ParentDirectory: {},
  Cancelled: {},
});

class ReadDirectory extends Command.Service<ReadDirectory>()("FilePicker/ReadDirectory", {
  args: { input: Schema.String, fromInput: Schema.Boolean, extensions: Schema.Array(Schema.String) },
  success: messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return Effect.fnUntraced(function* ({ input, fromInput, extensions }) {
      const expanded = input.startsWith("~/") ? homedir() + input.slice(1) : input;
      let directory = path.resolve(expanded || ".");
      if (fromInput && expanded) {
        const stat = yield* fs.stat(directory).pipe(Effect.option);
        if (stat._tag === "None" || stat.value.type !== "Directory") directory = path.dirname(directory);
      }
      const result = yield* Effect.gen(function* () {
        const names = yield* fs.readDirectory(directory);
        const entries = yield* Effect.forEach(names.filter((name) => !name.startsWith(".")), (name) => Effect.gen(function* () {
          const stat = yield* fs.stat(path.join(directory, name)).pipe(Effect.option);
          if (stat._tag === "None") return [];
          if (stat.value.type === "Directory") return [{ name, directory: true }];
          return stat.value.type === "File" && (extensions.length === 0 || extensions.includes(path.extname(name)))
            ? [{ name, directory: false }] : [];
        }), { concurrency: 16 });
        return entries.flat().sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
      }).pipe(Effect.result);
      return messages.LoadedDirectory({
        directory,
        entries: result._tag === "Success"
          ? [...(path.dirname(directory) !== directory ? [{ name: "..", directory: true }] : []), ...result.success]
          : [],
        error: result._tag === "Failure" ? "Cannot read this folder. Press Backspace to go up or Esc to return." : "",
      });
    });
  }));
}

export const FilePicker = OpenTui.component({
  name: "FilePicker",
  props: Schema.Struct({
    initialPath: Schema.String,
    // Extensions include the leading dot; an empty list shows all files.
    extensions: Schema.Array(Schema.String),
    title: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Struct({
    directory: Schema.String,
    entries: Schema.Array(directoryEntry),
    selected: Schema.Int,
    loading: Schema.Boolean,
    error: Schema.String,
  }),
  message: messages,
  events: Schema.NullOr(Schema.String),
}).make({
  init: ($) => $.set({ directory: "", entries: [], selected: 0, loading: true, error: "" })
    .run(ReadDirectory.make({ input: $.props.initialPath, fromInput: true, extensions: $.props.extensions })),
  update: {
    LoadedDirectory: ($, loaded) => $.evolve({ ...loaded, selected: 0, loading: false }),
    HighlightedEntry: ($, { index }) => $.evolve({ selected: index }),
    ChoseEntry: ($, { index }) => {
      const entry = $.model.entries[index];
      if ($.model.loading || !entry) return $.model;
      const input = path.join($.model.directory, entry.name);
      return entry.directory
        ? $.evolve({ loading: true, error: "" })
          .run(ReadDirectory.make({ input, fromInput: false, extensions: $.props.extensions }))
        : $.emit(input);
    },
    ParentDirectory: ($) => $.model.loading ? $.model : $.evolve({ loading: true, error: "" })
      .run(ReadDirectory.make({ input: path.dirname($.model.directory), fromInput: false, extensions: $.props.extensions })),
    Cancelled: ($) => $.emit(null).run(Command.interrupt(ReadDirectory)),
  },
  subscriptions: ({ model }) => [OpenTuiSubscription.onKeyPress(({ key, ctrl, meta, option, repeat, defaultPrevented }) => {
    if (defaultPrevented || ctrl || meta || option || repeat) return;
    if (key === "escape") return messages.Cancelled();
    if (key === "backspace") return messages.ParentDirectory();
    if (model.loading || !/^\p{L}$/u.test(key)) return;
    const letter = key.toLowerCase();
    const index = model.entries.findIndex(({ name }) => name.toLowerCase().startsWith(letter));
    return index < 0 ? undefined : messages.HighlightedEntry({ index });
  }, { preventDefault: true })],
  view: (h, model) => h.box.style({
    width: "100%", paddingX: 2, backgroundColor: gray,
    border: true, borderStyle: "double", borderColor: white,
    titleAlignment: "center", titleColor: white, flexDirection: "column",
  }).title(` ${h.props.title} `).children(
    h.text(shortenLabel(model.directory || "Opening folder…", h.props.width - 6))
      .style({ fg: black, height: h.props.height < 20 ? 1 : 2, wrapMode: "none" }),
    h.select.style({
      height: Math.max(1, Math.min(8, h.props.height - 10)), backgroundColor: blue, focusedBackgroundColor: blue,
      textColor: white, focusedTextColor: white,
      selectedBackgroundColor: cyan, selectedTextColor: yellow,
      showDescription: false, showScrollIndicator: true,
    }).key(model.directory).options(model.entries.map((entry) => ({
      // Leave room for the dialog border and padding, the selection marker, and the scrollbar.
      name: shortenLabel(entry.directory ? `[${entry.name}]` : entry.name, h.props.width - 10), description: "",
    }))).selectedIndex(model.selected).focused(!model.loading)
      .on("selectionChanged", ({ index }) => messages.HighlightedEntry({ index }))
      .on("itemSelected", ({ index }) => messages.ChoseEntry({ index })),
    h.text(model.loading ? "Reading folder…" : model.error || (model.entries.some((entry) => !entry.directory)
      ? "Choose a file. Type a letter to jump." : "No matching files. Type a letter to jump.")).style({
      fg: model.error ? red : black, height: 2, marginTop: h.props.height < 20 ? 0 : 1,
    }),
  ),
}).pipe(Component.provide(ReadDirectory.layer));
