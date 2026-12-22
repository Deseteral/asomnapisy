import { BunFileSystem } from "@effect/platform-bun";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { expect, test } from "bun:test";
import { Effect, FileSystem } from "effect";
import { resolve } from "node:path";
import { TranslationForm } from "./tui.ts";

test("the translation form keeps edits and blocks invalid submissions", () => Effect.runPromise(
  Effect.gen(function* () {
    const app = yield* OpenTuiTest.mount(TranslationForm, { width: 80, height: 24 });
    const submit = app.pressKey("s", { ctrl: true });

    const textColors = app.setup.captureSpans().lines.flatMap(({ spans }) =>
      spans.filter(({ text }) => text.trim()).map(({ fg }) => fg.intent),
    );
    expect(new Set(textColors)).toEqual(new Set(["rgb"]));
    expect(app.captureFrame()).toContain("Translate Subtitles");
    expect(app.captureFrame()).toContain("•Ollama");
    expect(app.captureFrame()).toContain("Ctrl+T Translate  Ctrl+O Options");
    expect(app.captureFrame()).toContain("Enter Browse");
    expect(app.captureFrame().split("\n")[21]).toContain("Requires TMDB_ACCESS_TOKEN.");

    yield* submit;
    expect(app.captureFrame()).toContain("Enter a subtitle file or folder.");

    yield* app.typeText("./missing-tui-fixture.srt");
    yield* app.pressArrow("down");
    const beforeEnter = app.setup.captureSpans().cursor;
    yield* app.pressEnter;
    expect(app.setup.captureSpans().cursor).toEqual(beforeEnter);
    yield* app.pressKey("\t");
    yield* app.typeText("pl");
    yield* app.pressArrow("down");
    yield* app.pressArrow("right");
    yield* app.pressArrow("up");
    yield* app.pressKey("\t");
    yield* app.pressKey("\t");
    yield* app.typeText("fixture-model");

    yield* app.pressKey("t", { ctrl: true });
    expect(app.captureFrame()).toContain("Translate Subtitles");
    yield* app.pressKey("o", { ctrl: true });
    yield* app.pressKey("o", { ctrl: true });
    expect(app.captureFrame()).toContain("Translation Options");
    yield* app.pressKey("BACKSPACE");
    yield* app.pressKey("BACKSPACE");
    yield* app.typeText("0");
    yield* submit;
    expect(app.captureFrame()).toContain("Lines per chunk must be a positive whole number.");

    yield* app.pressKey("BACKSPACE");
    yield* app.typeText("2");
    yield* app.pressKey("\t", { shift: true });
    yield* app.pressArrow("up");
    yield* app.pressArrow("right");
    yield* app.pressArrow("down");
    expect(app.captureFrame()).toContain("•On");
    yield* app.pressKey("t", { ctrl: true });
    expect(app.captureFrame()).toContain("LMSTUDIO_URL");
    expect(app.captureFrame()).toContain("•LM Studio");
    expect(app.captureFrame()).toContain("fixture-model");
    yield* app.resize(50, 12);
    expect(app.captureFrame()).toContain("•LM Studio");
    yield* app.resize(80, 24);

    yield* app.pressKey("\t", { shift: true });
    yield* app.pressEnter;
    expect(app.captureFrame()).toContain("Enter the path to an existing subtitle file or folder.");
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
));

test("the compact form keeps focus and errors visible without changing a pasted path", () => Effect.runPromise(
  Effect.gen(function* () {
    const paths: string[] = [];
    const { stat } = FileSystem.makeNoop({});
    const app = yield* OpenTuiTest.mount(TranslationForm, { width: 80, height: 24 }).pipe(
      Effect.provide(FileSystem.layerNoop({ stat: (input) => {
        paths.push(input);
        return stat(input);
      } })),
    );
    const input = " ./" + "nested-directory/".repeat(65) + "subtitles ";
    yield* Effect.promise(() => app.setup.mockInput.pasteBracketedText(input));
    yield* app.settle;
    yield* app.pressKey("\t");
    yield* app.pressKey("\t");
    yield* app.typeText("pl");
    yield* app.pressKey("\t");
    yield* app.pressKey("\t");
    yield* app.resize(50, 12);
    const label = (name: string): { fg: number[]; bg: number[] } => {
      const span = app.setup.captureSpans().lines.flatMap(({ spans }) => spans).find(({ text }) => text.includes(name));
      if (!span) throw new Error(`Missing label: ${name}`);
      return { fg: span.fg.toInts(), bg: span.bg.toInts() };
    };
    const focusedModel = label("Model ID");
    expect(focusedModel.bg).not.toEqual(focusedModel.fg);
    yield* app.typeText("fixture-model");
    yield* app.pressKey("s", { ctrl: true });
    expect(paths).toEqual([input]);
    const frame = app.captureFrame();
    expect(label("Subtitle path")).toEqual(focusedModel);
    expect(label("Model ID")).toEqual({ fg: focusedModel.bg, bg: focusedModel.fg });
    expect(frame).toContain("Error: Enter the path to an existing");
    expect(frame).toContain("subtitle file or folder.");
    expect(frame).toContain("↑/↓ Tab Move  Enter Browse  Ctrl+S Run  Esc Exit");
  }).pipe(Effect.scoped),
));

test("the picker shows distinct episode endings and chooses the original path", () => Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.stat(import.meta.path);
    const prefix = `Series ${"劇".repeat(55)}`;
    const second = `${prefix}.S01E02.tmdb-123.en.srt`;
    const paths: string[] = [];
    const app = yield* OpenTuiTest.mount(TranslationForm, { width: 80, height: 24 }).pipe(
      Effect.provide(FileSystem.layerNoop({
        stat: (input) => {
          paths.push(input);
          return Effect.succeed(file);
        },
        readDirectory: () => Effect.succeed([
          `${prefix}.S01E01.tmdb-123.en.srt`, second,
          ...Array.from({ length: 10 }, (_, i) => `Title ${i}.en.srt`),
        ]),
      })),
    );
    yield* app.pressEnter;
    expect(app.captureFrame()).toContain("S01E01.tmdb-123.en.srt");
    expect(app.captureFrame()).toContain("S01E02.tmdb-123.en.srt");
    expect(app.captureFrame()).toContain("Title 9.en.srt");
    yield* app.resize(50, 12);
    yield* app.pressArrow("down");
    yield* app.pressArrow("down");
    expect(app.captureFrame()).toContain("S01E02.tmdb-123.en.srt");
    yield* app.pressEnter;
    paths.length = 0;
    yield* app.pressKey("\t");
    yield* app.pressKey("\t");
    yield* app.typeText("pl");
    yield* app.pressKey("\t");
    yield* app.pressKey("\t");
    yield* app.typeText("fixture-model");
    yield* app.pressKey("s", { ctrl: true });
    expect(paths).toEqual([resolve(second)]);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
));

test("the picker skips dot entries and jumps to the first matching visible name", () => Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.stat(".");
    const app = yield* OpenTuiTest.mount(TranslationForm, { width: 80, height: 24 }).pipe(
      Effect.provide(FileSystem.layerNoop({
        stat: (input) => Effect.succeed({ ...directory, type: input.endsWith(".srt") ? "File" : "Directory" }),
        readDirectory: (input) => Effect.succeed(input === resolve("Box")
          ? ["Inside.srt"] : ["Zebra.srt", "Bucket", ".hidden-dir", "Barn.srt", "Box", ".hidden.srt", "Épisode.srt"]),
      })),
    );
    yield* app.pressEnter;
    const frame = app.captureFrame();
    expect(frame).toContain("[..]");
    expect(frame).toContain("[Bucket]");
    expect(frame).toContain("Barn.srt");
    expect(frame).not.toContain(".hidden");

    yield* app.pressKey("é");
    expect(app.captureFrame()).toContain("▶ Épisode.srt");
    yield* app.pressKey("z", { ctrl: true });
    yield* app.pressKey("q");
    expect(app.captureFrame()).toContain("▶ Épisode.srt");
    yield* app.pressKey("B");
    expect(app.captureFrame()).toContain("▶ [Box]");
    yield* app.pressEnter;
    expect(app.captureFrame()).toContain("Inside.srt");
    yield* app.pressKey("BACKSPACE");
    expect(app.captureFrame()).toContain("[Box]");
    yield* app.pressEscape;
    expect(app.captureFrame()).toContain("Translate Subtitles");
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
));
