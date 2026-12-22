import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { TranslateArgs } from "../commands/translate.ts";

export const labels = {
  input: "Subtitle path",
  sourceLanguage: "Source language",
  targetLanguage: "Target language",
  llmProvider: "Provider",
  model: "Model ID",
  chunkSize: "Lines per chunk",
  surroundingContextLength: "Context per side",
  concurrency: "Parallel chunks",
  maxRetries: "Retries per chunk",
  reasoning: "Model reasoning",
  start: "Start translation",
} as const;

const textFields = Schema.Literals([
  "input", "sourceLanguage", "targetLanguage", "model",
  "chunkSize", "surroundingContextLength", "concurrency", "maxRetries",
]);
const field = Schema.Union([textFields, Schema.Literals(["llmProvider", "reasoning", "start"])]);
export type Field = typeof field.Type;
const page = Schema.Literals(["basic", "advanced"]);

export const pageFields: Record<typeof page.Type, readonly Field[]> = {
  basic: ["input", "sourceLanguage", "targetLanguage", "llmProvider", "model", "start"],
  advanced: ["chunkSize", "surroundingContextLength", "concurrency", "maxRetries", "reasoning", "start"],
};

export const terminalSize = Schema.Struct({ width: Schema.Int, height: Schema.Int });
export const messages = UiSchema.TaggedEnum({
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
const languageCode = Schema.Trim.check(Schema.makeFilter((value) => {
  try {
    Intl.getCanonicalLocales(value);
    return true;
  } catch {
    return false;
  }
}));

export const form = Schema.Struct({
  ...TranslateArgs.fields,
  input: Schema.String.check(Schema.isNonEmpty()),
  model: Schema.Trim.check(Schema.isNonEmpty()),
  sourceLanguage: languageCode,
  targetLanguage: languageCode,
  chunkSize: positiveInt,
  concurrency: positiveInt,
  surroundingContextLength: nonNegativeInt,
  maxRetries: nonNegativeInt,
});

export const invalidFields = [
  ["input", "Enter a subtitle file or folder."],
  ["sourceLanguage", "Enter a source language code, e.g. en."],
  ["targetLanguage", "Enter a target language code, e.g. pl."],
  ["model", "Enter the model ID as shown by your provider."],
  ["chunkSize", "Lines per chunk must be a positive whole number."],
  ["surroundingContextLength", "Context lines must be a whole number, zero or greater."],
  ["concurrency", "Parallel chunks must be a positive whole number."],
  ["maxRetries", "Retries must be a whole number, zero or greater."],
] as const;

export const model = Schema.Struct({
  size: terminalSize,
  draft: Schema.toEncoded(form),
  focus: field,
  page,
  error: Schema.String,
  checking: Schema.Boolean,
  pickingFile: Schema.Boolean,
});
