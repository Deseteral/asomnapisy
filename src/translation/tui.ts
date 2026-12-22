import { OpenTui, OpenTuiHost, OpenTuiSubscription } from "@effect/ui-opentui";
import { Deferred, Effect, Exit, FileSystem, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { homedir } from "node:os";
import { TranslateArgs, translationDefaults } from "../commands/translate.ts";
import { parseFilePath, SUPPORTED_SUBTITLE_INPUT_FILE_TYPES } from "../data/subtitle-file-info.ts";
import { LLM_PROVIDERS } from "../services/llm-client.ts";
import { black, blue, green, cyan, red, gray, yellow, white } from "../tui/colors.ts";
import { FilePicker } from "../tui/file-picker.ts";

const basicFields = {
  input: "Subtitle path",
  sourceLanguage: "Source language",
  targetLanguage: "Target language",
  llmProvider: "Provider",
  model: "Model ID",
  start: "Start translation",
} as const;
const advancedFields = {
  chunkSize: "Lines per chunk",
  surroundingContextLength: "Context per side",
  concurrency: "Parallel chunks",
  maxRetries: "Retries per chunk",
  reasoning: "Model reasoning",
  start: "Start translation",
} as const;
const pages = { basic: basicFields, advanced: advancedFields };
const labels = { ...basicFields, ...advancedFields };
const textFields = Schema.Literals([
  "input", "sourceLanguage", "targetLanguage", "model",
  "chunkSize", "surroundingContextLength", "concurrency", "maxRetries",
]);
const field = Schema.Union([textFields, Schema.Literals(["llmProvider", "reasoning", "start"])]);
type Field = typeof field.Type;
const page = Schema.Literals(["basic", "advanced"]);
const terminalSize = Schema.Struct({ width: Schema.Int, height: Schema.Int });
const messages = UiSchema.TaggedEnum({
  Edited: { field: textFields, value: Schema.String },
  SelectedProvider: { provider: TranslateArgs.fields.llmProvider },
  SelectedReasoning: { enabled: Schema.Boolean },
  MovedFocus: { backwards: Schema.Boolean },
  SwitchedPage: { page },
  OpenedBrowser: {},
  ClosedBrowser: { input: Schema.NullOr(Schema.String) },
  Resized: terminalSize.fields,
  Submitted: {},
  RejectedPath: { error: Schema.String },
  Validated: { args: TranslateArgs },
  Cancelled: {},
});

const positiveInt = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThan(0));
const nonNegativeInt = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const requiredText = Schema.Trim.check(Schema.isNonEmpty());
const languageCode = Schema.Trim.check(Schema.makeFilter((value) => {
  try {
    Intl.getCanonicalLocales(value);
    return true;
  } catch {
    return false;
  }
}));
const form = Schema.Struct({
  ...TranslateArgs.fields,
  input: Schema.String.check(Schema.isNonEmpty()),
  model: requiredText,
  sourceLanguage: languageCode,
  targetLanguage: languageCode,
  chunkSize: positiveInt,
  concurrency: positiveInt,
  surroundingContextLength: nonNegativeInt,
  maxRetries: nonNegativeInt,
});

class CheckPath extends Command.Service<CheckPath>()("CheckTranslationPath", {
  args: { args: TranslateArgs },
  success: messages,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return Effect.fnUntraced(function* ({ args }) {
      const input = args.input.startsWith("~/") ? homedir() + args.input.slice(1) : args.input;
      const stat = yield* fs.stat(input).pipe(Effect.option);
      if (stat._tag === "None" || (stat.value.type !== "File" && stat.value.type !== "Directory")) {
        return messages.RejectedPath({ error: "Enter the path to an existing subtitle file or folder." });
      }
      if (stat.value.type === "File") {
        const parsed = yield* parseFilePath(input, args.sourceLanguage, args.targetLanguage).pipe(Effect.result);
        if (parsed._tag === "Failure") return messages.RejectedPath({ error: parsed.failure.message });
      }
      return messages.Validated({ args: { ...args, input } });
    });
  }));
}

const invalidFields = [
  ["input", "Enter a subtitle file or folder."],
  ["sourceLanguage", "Enter a source language code, e.g. en."],
  ["targetLanguage", "Enter a target language code, e.g. pl."],
  ["model", "Enter the model ID as shown by your provider."],
  ["chunkSize", "Lines per chunk must be a positive whole number."],
  ["surroundingContextLength", "Context lines must be a whole number, zero or greater."],
  ["concurrency", "Parallel chunks must be a positive whole number."],
  ["maxRetries", "Retries must be a whole number, zero or greater."],
] as const;

export const TranslationForm = OpenTui.component({
  name: "TranslationForm",
  props: terminalSize,
  model: Schema.Struct({
    size: terminalSize,
    draft: Schema.toEncoded(form),
    focus: field,
    page,
    error: Schema.String,
    checking: Schema.Boolean,
    pickingFile: Schema.Boolean,
  }),
  message: messages,
  events: Schema.NullOr(TranslateArgs),
}).make({
  init: ({ props }) => ({
    size: props,
    draft: {
      ...translationDefaults,
      input: "",
      targetLanguage: "",
      llmProvider: "ollama",
      model: "",
      chunkSize: String(translationDefaults.chunkSize),
      surroundingContextLength: String(translationDefaults.surroundingContextLength),
      concurrency: String(translationDefaults.concurrency),
      maxRetries: String(translationDefaults.maxRetries),
    },
    focus: "input",
    page: "basic",
    error: "",
    checking: false,
    pickingFile: false,
  }),
  update: {
    Edited: ($, { field, value }) => $.model.checking ? $.model : $.evolve({
      draft: { ...$.model.draft, [field]: value }, error: "",
    }),
    SelectedProvider: ($, { provider }) => $.evolve({ draft: { ...$.model.draft, llmProvider: provider }, error: "" }),
    SelectedReasoning: ($, { enabled }) => $.evolve({ draft: { ...$.model.draft, reasoning: enabled }, error: "" }),
    MovedFocus: ($, { backwards }) => $.evolve({ focus: nextField($.model.page, $.model.focus, backwards) }),
    SwitchedPage: ($, { page }) => $.model.page === page ? $.model
      : $.evolve({ page, focus: page === "basic" ? "input" : "chunkSize", error: "" }),
    OpenedBrowser: ($) => $.model.checking ? $.model : $.evolve({ pickingFile: true }),
    ClosedBrowser: ($, { input }) => input === null ? $.evolve({ pickingFile: false })
      : $.evolve({ pickingFile: false, page: "basic", focus: "input", draft: { ...$.model.draft, input }, error: "" }),
    Resized: ($, { width, height }) => $.evolve({ size: { width, height } }),
    Submitted: ($) => {
      if ($.model.checking) return $.model;
      const { draft } = $.model;
      const args = Schema.decodeUnknownOption(form)(draft);
      if (args._tag === "None") {
        for (const [focus, error] of invalidFields) {
          if (Schema.decodeUnknownOption(form.fields[focus])(draft[focus])._tag === "None") {
            return $.evolve({ focus, error, page: focus in basicFields ? "basic" : "advanced" });
          }
        }
        return $.evolve({ error: "Check the translation settings." });
      }
      if (args.value.sourceLanguage.toLowerCase() === args.value.targetLanguage.toLowerCase()) {
        return $.evolve({ page: "basic", focus: "targetLanguage", error: "Choose a different target language." });
      }
      return $.evolve({ checking: true, error: "" }).run(CheckPath.make({ args: args.value }));
    },
    RejectedPath: ($, { error }) => $.evolve({ checking: false, error, page: "basic", focus: "input" }),
    Validated: ($, { args }) => $.emit(args),
    Cancelled: ($) => $.emit(null),
  },
  subscriptions: ({ model }) => [
    OpenTuiSubscription.onResize(({ width, height }) => messages.Resized({ width, height })),
    OpenTuiSubscription.shortcuts(model.pickingFile ? [] : [
      { key: "tab", shift: true, whileTyping: true, message: messages.MovedFocus({ backwards: true }) },
      { key: "tab", whileTyping: true, message: messages.MovedFocus({ backwards: false }) },
      { key: "up", repeat: true, whileTyping: true, message: messages.MovedFocus({ backwards: true }) },
      { key: "down", repeat: true, whileTyping: true, message: messages.MovedFocus({ backwards: false }) },
      ...(model.focus === "input" || model.focus === "start" ? [{
        key: "return", whileTyping: true,
        message: model.focus === "input" ? messages.OpenedBrowser() : messages.Submitted(),
      }] : []),
      { key: "s", ctrl: true, whileTyping: true, message: messages.Submitted() },
      { key: "t", ctrl: true, whileTyping: true, message: messages.SwitchedPage({ page: "basic" }) },
      { key: "o", ctrl: true, whileTyping: true, message: messages.SwitchedPage({ page: "advanced" }) },
      { key: "escape", whileTyping: true, message: messages.Cancelled() },
    ]),
  ],
  view: (h, { draft, page, focus, error, checking, pickingFile, size }) => {
    const setup = page === "basic";
    const compact = size.height < 20;
    const narrow = size.width < 69;
    const fields = Object.keys(pages[page]) as Field[];
    // Reserve two rows each for the bars, border, and wrapped status text.
    const visibleRows = Math.max(1, size.height - 6);
    const first = Math.max(0, Math.min(fields.indexOf(focus), fields.length - visibleRows));
    const dialog = pickingFile ? FilePicker(h, {
      props: {
        initialPath: draft.input,
        extensions: SUPPORTED_SUBTITLE_INPUT_FILE_TYPES.map((extension) => `.${extension}`),
        title: "Open Subtitle (*.srt)",
        width: size.width,
      },
      onEmit: (input) => messages.ClosedBrowser({ input }),
    }) : h.box.style({
      width: "100%", flexGrow: 1, paddingX: 2, backgroundColor: gray,
      border: true, borderStyle: "double", borderColor: white,
      titleAlignment: "center", titleColor: white, flexDirection: "column",
    }).title(setup ? " Translate Subtitles " : " Translation Options ").children(
      (compact ? fields.slice(first, first + visibleRows) : fields).map((name) => {
        const active = focus === name;
        if (name === "start") {
          return h.text(h.span("  Start translation  ").style({
            fg: active ? green : black, bg: active ? black : green,
          })).key(name);
        }
        const choices = name === "llmProvider" ? ["Ollama", "LM Studio", "OpenRouter"] : ["Off", "On"];
        const selected = name === "llmProvider" ? LLM_PROVIDERS.indexOf(draft.llmProvider) : Number(draft.reasoning);
        const control = name === "llmProvider" || name === "reasoning"
          ? h.tabSelect.style({
            height: 1, tabWidth: name === "reasoning" && narrow ? 8 : 13, flexGrow: 1, width: 0,
            showDescription: false, showUnderline: false,
            backgroundColor: cyan, focusedBackgroundColor: cyan,
            textColor: black, focusedTextColor: black, selectedTextColor: yellow,
            selectedBackgroundColor: blue,
          }).options(choices.map((choice, index) => ({ name: `${selected === index ? "•" : " "}${choice}`, description: "" })))
            .selectedIndex(selected)
            .focused(active)
            .on("selectionChanged", ({ index }) => name === "llmProvider"
              ? messages.SelectedProvider({ provider: LLM_PROVIDERS[index] ?? draft.llmProvider })
              : messages.SelectedReasoning({ enabled: index === 1 }))
          : h.input.style({
            flexGrow: 1, width: 0,
            ...(name === "input" ? { maxLength: Number.MAX_SAFE_INTEGER } : {}),
            backgroundColor: blue, focusedBackgroundColor: blue,
            textColor: white, focusedTextColor: yellow, placeholderColor: white, cursorColor: green,
            cursorStyle: { style: "line" },
          }).value(draft[name]).focused(active)
            .placeholder(name === "input" ? "Subtitle file or folder" : name === "targetLanguage" ? "e.g. pl" : name === "model" ? "Provider model ID" : "")
            .on("input", ({ value }) => messages.Edited({ field: name, value }));
        return h.box.style({ flexDirection: "row", marginBottom: compact || name === "sourceLanguage" || name === "concurrency" ? 0 : 1 }).key(name).children(
          h.text(` ${labels[name]}`.padEnd(20))
            .style({ width: 21, fg: active ? gray : black, bg: active ? black : gray }),
          control,
        );
      }),
      h.box.style({ flexGrow: 1 }),
      h.text(checking ? "Checking subtitle path…" : error ? h.b(`Error: ${error}`) : (!setup
        ? "Defaults work for most subtitles."
        : draft.llmProvider === "openrouter" ? "Requires TMDB_ACCESS_TOKEN and OPENROUTER_API_KEY."
          : `Requires TMDB_ACCESS_TOKEN. ${draft.llmProvider === "ollama" ? "OLLAMA_URL" : "LMSTUDIO_URL"} is optional.`),
      ).style({ fg: error ? red : black, maxHeight: compact ? 2 : "auto" }),
    );

    return h.box.style({ width: "100%", height: "100%", flexDirection: "column" }).children(
      h.box.style({ backgroundColor: gray, paddingX: 1 }).children(
        h.text(h.b("asomnapisy"), "  ",
          h.span(" ", h.span("Ctrl+T").style({ fg: red }), " Translate ").style({ bg: setup ? green : gray }),
          h.span(" ", h.span("Ctrl+O").style({ fg: red }), " Options ").style({ bg: setup ? gray : green }),
        ).style({ fg: black, height: 1, wrapMode: "none" }),
      ),
      dialog,
      h.box.style({ backgroundColor: gray, paddingX: 1 }).children(
        (pickingFile ? h.text(
          h.span("↑/↓").style({ fg: red }), " Move  ", h.span("Enter").style({ fg: red }), " Open  ",
          h.span(narrow ? "Bksp" : "Backspace").style({ fg: red }), " Up  ", h.span("Esc").style({ fg: red }), " Cancel",
        ) : h.text(
          h.span("↑/↓ Tab").style({ fg: red }), " Move  ",
          ...(focus === "input" ? [h.span("Enter").style({ fg: red }), " Browse  "] : []),
          ...(!narrow || focus === "llmProvider" || focus === "reasoning" ? [h.span("←/→").style({ fg: red }), " Select  "] : []),
          h.span("Ctrl+S").style({ fg: red }), " Run  ", h.span("Esc").style({ fg: red }), " Exit",
        )).style({ fg: black, wrapMode: "none", height: 1 }),
      ),
    );
  },
}).pipe(Component.provide(CheckPath.layer));

function nextField(page: keyof typeof pages, focus: Field, backwards: boolean): Field {
  const fields = Object.keys(pages[page]) as Field[];
  return fields[(fields.indexOf(focus) + (backwards ? fields.length - 1 : 1)) % fields.length] ?? focus;
}

export const setupTranslation = Effect.gen(function* () {
  const result = yield* Deferred.make<typeof TranslateArgs.Type | null>();
  yield* OpenTuiHost.mountEffect(TranslationForm, {
    width: process.stdout.columns ?? 80, height: process.stdout.rows ?? 24,
  }, {
    onEmit: (args) => { Deferred.doneUnsafe(result, Exit.succeed(args)); },
    renderer: {
      backgroundColor: blue,
      useMouse: false,
      onDestroy: () => { Deferred.doneUnsafe(result, Exit.succeed(null)); },
    },
  });
  return yield* Deferred.await(result);
}).pipe(Effect.scoped);
