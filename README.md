# Game Term Localization Tool

This is a no-ChatGPT-account game localization MVP. Users upload an Excel workbook, choose source/target languages, enter the string count, and download a translated Excel workbook.

## 本機啟動

1. Copy `.env.example` to `.env`
2. Add `OPENAI_API_KEY`
3. Start:

```bash
/Users/yunajong/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node server.mjs
```

4. 打開：

```text
http://127.0.0.1:8787
```

## Current workflow

- Upload `.xlsx`
- Select source language and target language
- Enter string count for: `Use glossary and translate all X strings accurately.`
- The app auto-detects the source column from the first sheet
- The app writes translations into the target language column, or creates it if missing
- Download the translated `.xlsx`

## Later additions

- Project glossary and style guide storage
- Login and client permissions
- Usage limits
- Translation memory
- Batch job history
