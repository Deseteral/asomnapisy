import { OpenTui, OpenTuiHost, OpenTuiSubscription } from "@effect/ui-opentui";
import { Deferred, Effect, Exit, FileSystem, Schema } from "effect";
import { Command, Component } from "effect/ui";
import { homedir } from "node:os";
import { TranslateArgs, translationDefaults } from "../commands/translate.ts";
import { parseFilePath } from "../data/subtitle-file-info.ts";
import { blue } from "../tui/colors.ts";
import { form, invalidFields, messages, model, pageFields, terminalSize } from "./tui-state.ts";
import { translationView } from "./tui-view.ts";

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

export const TranslationForm = OpenTui.component({
  name: "TranslationForm",
  props: terminalSize,
  model,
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
    MovedFocus: ($, { backwards }) => {
      const { page, focus } = $.model;
      const fields = pageFields[page];
      const offset = backwards ? fields.length - 1 : 1;
      return $.evolve({ focus: fields[(fields.indexOf(focus) + offset) % fields.length] ?? focus });
    },
    SwitchedPage: ($, { page }) => $.model.page === page ? $.model
      : $.evolve({ page, focus: page === "basic" ? "input" : "chunkSize", error: "" }),
    OpenedBrowser: ($) => $.model.checking ? $.model : $.evolve({ pickingFile: true }),
    ClosedBrowser: ($, { input }) => {
      if (input === null) return $.evolve({ pickingFile: false });
      return $.evolve({ pickingFile: false, page: "basic", focus: "input", draft: { ...$.model.draft, input }, error: "" });
    },
    Resized: ($, { width, height }) => $.evolve({ size: { width, height } }),
    Submitted: ($) => {
      if ($.model.checking) return $.model;
      const { draft } = $.model;
      const args = Schema.decodeUnknownOption(form)(draft);
      if (args._tag === "None") {
        for (const [focus, error] of invalidFields) {
          if (Schema.decodeUnknownOption(form.fields[focus])(draft[focus])._tag === "None") {
            return $.evolve({ focus, error, page: pageFields.basic.includes(focus) ? "basic" : "advanced" });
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
  subscriptions: ({ model: { focus, pickingFile } }) => [
    OpenTuiSubscription.onResize(({ width, height }) => messages.Resized({ width, height })),
    OpenTuiSubscription.shortcuts(pickingFile ? [] : [
      { key: "tab", shift: true, whileTyping: true, message: messages.MovedFocus({ backwards: true }) },
      { key: "tab", whileTyping: true, message: messages.MovedFocus({ backwards: false }) },
      { key: "up", repeat: true, whileTyping: true, message: messages.MovedFocus({ backwards: true }) },
      { key: "down", repeat: true, whileTyping: true, message: messages.MovedFocus({ backwards: false }) },
      ...(focus === "input" || focus === "start" ? [{
        key: "return", whileTyping: true,
        message: focus === "input" ? messages.OpenedBrowser() : messages.Submitted(),
      }] : []),
      { key: "s", ctrl: true, whileTyping: true, message: messages.Submitted() },
      { key: "t", ctrl: true, whileTyping: true, message: messages.SwitchedPage({ page: "basic" }) },
      { key: "o", ctrl: true, whileTyping: true, message: messages.SwitchedPage({ page: "advanced" }) },
      { key: "escape", whileTyping: true, message: messages.Cancelled() },
    ]),
  ],
  view: translationView,
}).pipe(Component.provide(CheckPath.layer));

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
