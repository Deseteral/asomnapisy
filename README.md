# asomnapisy

CLI tool for translating movie subtitles using LLMs.

## Features

- Supports [OpenRouter](https://openrouter.ai/), [LM Studio](https://lmstudio.ai/) and [Ollama](https://ollama.com/) as LLM providers.
- Provides high quality translations by the way of supplying surrounding subtitles for additional translation context.
- Integrates with TMDB to fetch media description for more translation context.
- Batch processing of entire directories (for episodic content for example).
- Extracts subtitles from video files (requires `ffmpeg`).

## Usage

Run `asomnapisy` with no arguments in an interactive terminal to open the subtitle translation form. Type the path to an `.srt` file or a folder, or press Enter while **Subtitle path** is focused to browse. Use Up/Down or Tab/Shift+Tab to move between fields, and Left/Right to change the provider or reasoning setting. Ctrl+T opens **Translate** and Ctrl+O opens **Options**. Press Ctrl+S or focus **Start translation** and press Enter to start. The form closes and translation progress appears in the terminal. Esc quits the form without translating.

Source files need the source language code and TMDB ID in their names, for example `Movie.tmdb-123.en.srt`. Set the environment variables below before starting a translation.

For scripts or subtitle extraction, keep using the CLI subcommands:

```bash
asomnapisy translate <file.srt> \
  --targetLanguage pl \
  --llmProvider lmstudio \
  --model <model-id>
```

## Setup

Provide these environment variables when required:
- `TMDB_ACCESS_TOKEN` - (required) for movie/series metadata lookup.
- `OPENROUTER_API_KEY` - when using OpenRouter as provider.
- `OLLAMA_URL` - when using Ollama as provider (defaults to `http://localhost:11434`).
- `LMSTUDIO_URL` - when using LM Studio as provider (defaults to `http://localhost:1234`).

## Build
This program is built with [Bun](https://bun.sh), TypeScript, and [Effect](https://effect.website).

No build step required - Bun runs TypeScript directly.

```bash
bun install
bun run src/main.ts --help
```

Run `bun run build` to create standalone Linux x64 and macOS arm64 executables. The build installs the locked OpenTUI native packages for both targets.

## License
This project is licensed under the [MIT license](LICENSE).
