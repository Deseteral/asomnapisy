import { BunFileSystem } from "@effect/platform-bun";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TranslationForm } from "./tui.ts";

test("the translation form keeps edits and blocks invalid submissions", () => Effect.runPromise(
  Effect.gen(function* () {
    const app = yield* OpenTuiTest.mount(TranslationForm, {});
    const submit = app.pressKey("s", { ctrl: true });

    const textColors = app.setup.captureSpans().lines.flatMap(({ spans }) =>
      spans.filter(({ text }) => text.trim()).map(({ fg }) => fg.intent),
    );
    expect(new Set(textColors)).toEqual(new Set(["rgb"]));
    expect(app.captureFrame()).toContain("Translate Subtitles");
    expect(app.captureFrame()).toContain("•Ollama");

    yield* submit;
    expect(app.captureFrame()).toContain("Enter a subtitle file or folder.");

    yield* app.typeText("./missing-tui-fixture.srt");
    yield* app.pressEnter;
    yield* app.pressKey("\t");
    yield* app.typeText("pl");
    yield* app.pressKey("\t");
    yield* app.pressArrow("right");
    yield* app.pressKey("\t");
    yield* app.typeText("fixture-model");

    yield* app.pressKey("F2");
    expect(app.captureFrame()).toContain("Translation Options");
    yield* app.pressKey("BACKSPACE");
    yield* app.pressKey("BACKSPACE");
    yield* app.typeText("0");
    yield* submit;
    expect(app.captureFrame()).toContain("Lines per chunk must be a positive whole number.");

    yield* app.pressKey("BACKSPACE");
    yield* app.typeText("2");
    yield* app.pressKey("F2");
    expect(app.captureFrame()).toContain("LMSTUDIO_URL");
    expect(app.captureFrame()).toContain("•LM Studio");
    expect(app.captureFrame()).toContain("fixture-model");

    yield* submit;
    expect(app.captureFrame()).toContain("Enter the path to an existing subtitle file or folder.");
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
));
