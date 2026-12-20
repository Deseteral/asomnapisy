import { OpenTui, OpenTuiHost, OpenTuiSubscription } from "@effect/ui-opentui";
import { RGBA } from "@opentui/core";
import { Deferred, Effect, Exit, FileSystem, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { homedir } from "node:os";
import { TranslateArgs, translationDefaults } from "../commands/translate.ts";
import { parseFilePath } from "../data/subtitle-file-info.ts";
import { LLM_PROVIDERS } from "../services/llm-client.ts";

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
const foreground = RGBA.defaultForeground();
const textFields = Schema.Literals([
  "input", "sourceLanguage", "targetLanguage", "model",
  "chunkSize", "surroundingContextLength", "concurrency", "maxRetries",
]);
const field = Schema.Union([textFields, Schema.Literals(["llmProvider", "reasoning", "start"])]);
type Field = typeof field.Type;
const messages = UiSchema.TaggedEnum({
  Edited: { field: textFields, value: Schema.String },
  SelectedProvider: { provider: TranslateArgs.fields.llmProvider },
  SelectedReasoning: { enabled: Schema.Boolean },
  MovedFocus: { backwards: Schema.Boolean },
  SwitchedPage: {},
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
  input: requiredText,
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
  model: Schema.Struct({
    draft: Schema.toEncoded(form),
    focus: field,
    page: Schema.Literals(["basic", "advanced"]),
    error: Schema.String,
    checking: Schema.Boolean,
  }),
  message: messages,
  events: Schema.NullOr(TranslateArgs),
}).make({
  init: () => ({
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
  }),
  update: {
    Edited: ($, { field, value }) => $.model.checking ? $.model : $.evolve({
      draft: { ...$.model.draft, [field]: value }, error: "",
    }),
    SelectedProvider: ($, { provider }) => $.evolve({ draft: { ...$.model.draft, llmProvider: provider }, error: "" }),
    SelectedReasoning: ($, { enabled }) => $.evolve({ draft: { ...$.model.draft, reasoning: enabled }, error: "" }),
    MovedFocus: ($, { backwards }) => $.evolve({ focus: nextField($.model.page, $.model.focus, backwards) }),
    SwitchedPage: ($) => $.model.page === "basic"
      ? $.evolve({ page: "advanced", focus: "chunkSize", error: "" })
      : $.evolve({ page: "basic", focus: "input", error: "" }),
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
  subscriptions: ({ model }) => [OpenTuiSubscription.shortcuts([
    { key: "tab", shift: true, whileTyping: true, message: messages.MovedFocus({ backwards: true }) },
    { key: "tab", whileTyping: true, message: messages.MovedFocus({ backwards: false }) },
    { key: "return", whileTyping: true, message: model.focus === "start"
      ? messages.Submitted() : messages.MovedFocus({ backwards: false }) },
    { key: "s", ctrl: true, whileTyping: true, message: messages.Submitted() },
    { key: "f2", whileTyping: true, message: messages.SwitchedPage() },
    { key: "escape", whileTyping: true, message: messages.Cancelled() },
  ])],
  view: (h, { draft, page, focus, error, checking }) =>
    h.box.style({
      width: 70, maxWidth: "100%", paddingX: 2,
      border: true, borderStyle: "rounded", borderColor: foreground, flexDirection: "column",
    }).children(
      h.text(h.b("asomnapisy"), "  /  Translate subtitles").style({ fg: foreground }),
      h.text(page === "basic" ? "01  Translation setup" : "02  Advanced settings")
        .style({ fg: foreground, marginBottom: 1 }),
      Object.keys(pages[page]).map((key) => {
        const name = key as Field;
        const active = focus === name;
        if (name === "start") {
          return h.text(active ? " ›  " : "    ", h.b("[ Start translation ]"))
            .key(name).style({ fg: foreground });
        }
        const choices = name === "llmProvider" ? ["Ollama", "LM Studio", "OpenRouter"] : ["Off", "On"];
        const selected = name === "llmProvider" ? LLM_PROVIDERS.indexOf(draft.llmProvider) : Number(draft.reasoning);
        const control = name === "llmProvider" || name === "reasoning"
          ? h.tabSelect.style({
            height: 1, tabWidth: 13, flexGrow: 1, width: 0,
            showDescription: false, showUnderline: false, showScrollArrows: false,
            textColor: foreground, focusedTextColor: foreground, selectedTextColor: foreground,
            focusedBackgroundColor: "transparent", selectedBackgroundColor: "transparent",
          }).options(choices.map((choice, index) => ({ name: `${selected === index ? "✓" : " "}${choice}`, description: "" })))
            .selectedIndex(selected)
            .focused(active)
            .on("selectionChanged", ({ index }) => name === "llmProvider"
              ? messages.SelectedProvider({ provider: LLM_PROVIDERS[index] ?? draft.llmProvider })
              : messages.SelectedReasoning({ enabled: index === 1 }))
          : h.input.style({
            flexGrow: 1, width: 0,
            textColor: foreground, focusedTextColor: foreground, placeholderColor: foreground, cursorColor: foreground,
            cursorStyle: { style: "line" },
          }).value(draft[name]).focused(active)
            .placeholder(name === "input" ? "Movie.tmdb-123.en.srt or a folder" : name === "targetLanguage" ? "e.g. pl" : name === "model" ? "Model ID from your provider" : "")
            .on("input", ({ value }) => messages.Edited({ field: name, value }));
        return h.box.style({ flexDirection: "row", marginBottom: 1 }).key(name).children(
          h.text(active ? "› " : "  ", labels[name])
            .style({ width: 23, fg: foreground }),
          control,
        );
      }),
      h.text(checking ? "Checking subtitle path…" : error ? h.b(`Error: ${error}`) : (page === "advanced"
        ? "Defaults work for most subtitles."
        : draft.llmProvider === "openrouter" ? "Requires TMDB_ACCESS_TOKEN and OPENROUTER_API_KEY."
          : `Requires TMDB_ACCESS_TOKEN. ${draft.llmProvider === "ollama" ? "OLLAMA_URL" : "LMSTUDIO_URL"} is optional.`),
      ).style({ fg: foreground, marginTop: 1 }),
      h.text(`Tab / Shift+Tab  Move    ←/→  Choose    Ctrl+S  Start\nF2  ${page === "basic" ? "Advanced" : "Setup"}    Esc  Quit`)
        .style({ fg: foreground, marginTop: 1 }),
    ),
}).pipe(Component.provide(CheckPath.layer));

function nextField(page: keyof typeof pages, focus: Field, backwards: boolean): Field {
  const fields = Object.keys(pages[page]) as Field[];
  return fields[(fields.indexOf(focus) + (backwards ? fields.length - 1 : 1)) % fields.length] ?? focus;
}

export const setupTranslation = Effect.gen(function* () {
  const result = yield* Deferred.make<typeof TranslateArgs.Type | null>();
  yield* OpenTuiHost.mountEffect(TranslationForm, {}, {
    onEmit: (args) => { Deferred.doneUnsafe(result, Exit.succeed(args)); },
    renderer: {
      backgroundColor: RGBA.defaultBackground(),
      useMouse: false,
      onDestroy: () => { Deferred.doneUnsafe(result, Exit.succeed(null)); },
    },
  });
  return yield* Deferred.await(result);
}).pipe(Effect.scoped);
