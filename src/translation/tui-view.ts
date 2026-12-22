import type { OpenTui } from "@effect/ui-opentui";
import type { FileSystem } from "effect";
import { SUPPORTED_SUBTITLE_INPUT_FILE_TYPES } from "../data/subtitle-file-info.ts";
import { LLM_PROVIDERS } from "../services/llm-client.ts";
import { black, blue, cyan, gray, green, red, white, yellow } from "../tui/colors.ts";
import { FilePicker } from "../tui/file-picker.ts";
import { labels, messages, pageFields, type Field, type model } from "./tui-state.ts";

type Message = typeof messages.Type;
type Model = typeof model.Type;
type Ui = OpenTui.H<Message>;

const subtitleExtensions = SUPPORTED_SUBTITLE_INPUT_FILE_TYPES.map((extension) => `.${extension}`);
const placeholders: Partial<Record<Field, string>> = {
  input: "Subtitle file or folder",
  targetLanguage: "e.g. pl",
  model: "Provider model ID",
};
const providers = {
  ollama: { name: "Ollama", help: "Requires TMDB_ACCESS_TOKEN. OLLAMA_URL is optional." },
  lmstudio: { name: "LM Studio", help: "Requires TMDB_ACCESS_TOKEN. LMSTUDIO_URL is optional." },
  openrouter: { name: "OpenRouter", help: "Requires TMDB_ACCESS_TOKEN and OPENROUTER_API_KEY." },
};
const providerNames = LLM_PROVIDERS.map((provider) => providers[provider].name);

function fieldControl(h: Ui, name: Exclude<Field, "start">, { draft, focus }: Model, narrow: boolean): OpenTui.NoTextContent<Message> {
  const active = focus === name;
  if (name === "llmProvider" || name === "reasoning") {
    const provider = name === "llmProvider";
    const choices = provider ? providerNames : ["Off", "On"];
    const selected = provider ? LLM_PROVIDERS.indexOf(draft.llmProvider) : Number(draft.reasoning);
    return h.tabSelect.style({
      height: 1, tabWidth: !provider && narrow ? 8 : 13, flexGrow: 1, width: 0,
      showDescription: false, showUnderline: false,
      backgroundColor: cyan, focusedBackgroundColor: cyan,
      textColor: black, focusedTextColor: black, selectedTextColor: yellow,
      selectedBackgroundColor: blue,
    }).options(choices.map((choice, index) => ({ name: `${selected === index ? "•" : " "}${choice}`, description: "" })))
      .selectedIndex(selected).focused(active)
      .on("selectionChanged", ({ index }) => provider
        ? messages.SelectedProvider({ provider: LLM_PROVIDERS[index] ?? draft.llmProvider })
        : messages.SelectedReasoning({ enabled: index === 1 }));
  }

  return h.input.style({
    flexGrow: 1, width: 0,
    ...(name === "input" ? { maxLength: Number.MAX_SAFE_INTEGER } : {}),
    backgroundColor: blue, focusedBackgroundColor: blue,
    textColor: white, focusedTextColor: yellow, placeholderColor: white, cursorColor: green,
    cursorStyle: { style: "line" },
  }).value(draft[name]).focused(active).placeholder(placeholders[name] ?? "")
    .on("input", ({ value }) => messages.Edited({ field: name, value }));
}

function formPanel(h: Ui, model: Model, narrow: boolean): OpenTui.NoTextContent<Message> {
  const { draft, page, focus, error, checking, size } = model;
  const compact = size.height < 20;
  const fields = pageFields[page];
  // Reserve two rows each for the bars, border, and wrapped status text.
  const visibleRows = Math.max(1, size.height - 6);
  const first = Math.max(0, Math.min(fields.indexOf(focus), fields.length - visibleRows));
  const visibleFields = compact ? fields.slice(first, first + visibleRows) : fields;

  const help = page === "basic" ? providers[draft.llmProvider].help : "Defaults work for most subtitles.";
  const status = checking ? "Checking subtitle path…" : error ? h.b(`Error: ${error}`) : help;

  return h.box.style({
    width: "100%", flexGrow: 1, paddingX: 2, backgroundColor: gray,
    border: true, borderStyle: "double", borderColor: white,
    titleAlignment: "center", titleColor: white, flexDirection: "column",
  }).title(page === "basic" ? " Translate Subtitles " : " Translation Options ").children(
    visibleFields.map((name) => {
      const active = focus === name;
      if (name === "start") {
        return h.text(h.span(`  ${labels.start}  `).style({
          fg: active ? green : black, bg: active ? black : green,
        })).key(name);
      }
      const marginBottom = compact || name === "sourceLanguage" || name === "concurrency" ? 0 : 1;
      return h.box.style({ flexDirection: "row", marginBottom }).key(name).children(
        h.text(` ${labels[name]}`.padEnd(20))
          .style({ width: 21, fg: active ? gray : black, bg: active ? black : gray }),
        fieldControl(h, name, model, narrow),
      );
    }),
    h.box.style({ flexGrow: 1 }),
    h.text(status).style({ fg: error ? red : black, maxHeight: compact ? 2 : "auto" }),
  );
}

function shortcutBar(h: Ui, { pickingFile, focus }: Model, narrow: boolean): OpenTui.NoTextContent<Message> {
  const shortcuts: readonly (readonly [key: string, action: string])[] = pickingFile ? [
    ["↑/↓", " Move  "], ["Enter", " Open  "], [narrow ? "Bksp" : "Backspace", " Up  "], ["Esc", " Cancel"],
  ] : [
    ["↑/↓ Tab", " Move  "],
    ...(focus === "input" ? [["Enter", " Browse  "]] as const : []),
    ...(!narrow || focus === "llmProvider" || focus === "reasoning" ? [["←/→", " Select  "]] as const : []),
    ["Ctrl+S", " Run  "], ["Esc", " Exit"],
  ];
  return h.box.style({ backgroundColor: gray, paddingX: 1 }).children(
    h.text(shortcuts.flatMap(([key, action]) => [h.span(key).style({ fg: red }), action]))
      .style({ fg: black, wrapMode: "none", height: 1 }),
  );
}

export function translationView(h: Ui, model: Model): OpenTui.NoTextContent<Message, FileSystem.FileSystem> {
  const { page, draft, pickingFile, size } = model;
  const narrow = size.width < 69;
  const setup = page === "basic";
  return h.box.style({ width: "100%", height: "100%", flexDirection: "column" }).children(
    h.box.style({ backgroundColor: gray, paddingX: 1 }).children(
      h.text(h.b("asomnapisy"), "  ",
        h.span(" ", h.span("Ctrl+T").style({ fg: red }), " Translate ").style({ bg: setup ? green : gray }),
        h.span(" ", h.span("Ctrl+O").style({ fg: red }), " Options ").style({ bg: setup ? gray : green }),
      ).style({ fg: black, height: 1, wrapMode: "none" }),
    ),
    pickingFile ? FilePicker(h, {
      props: { initialPath: draft.input, extensions: subtitleExtensions, title: "Open Subtitle (*.srt)", width: size.width },
      onEmit: (input) => messages.ClosedBrowser({ input }),
    }) : formPanel(h, model, narrow),
    shortcutBar(h, model, narrow),
  );
}
