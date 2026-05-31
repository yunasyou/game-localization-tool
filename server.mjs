import http from "node:http";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve, basename } from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = resolve(import.meta.dirname);
const publicDir = join(root, "public");
const uploadDir = join(root, ".uploads");

loadDotEnv(join(root, ".env"));

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
const model = process.env.OPENAI_MODEL || "gpt-5-mini";
const apiKey = process.env.OPENAI_API_KEY;
const pythonPath = process.env.PYTHON_PATH || "python3";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "POST" && url.pathname === "/api/translate-excel") {
      await handleTranslateExcel(req, res);
      return;
    }

    if (req.method === "GET") {
      await serveStatic(url.pathname, res);
      return;
    }

    sendJson(res, 405, { error: "Method not allowed" });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: error.message || "Server error." });
  }
});

server.listen(port, host, () => {
  console.log(`Localization pipeline is running at http://${host}:${port}`);
  if (!apiKey) {
    console.log("OPENAI_API_KEY is not set yet. Add it to game-localization-tool/.env before translating.");
  }
});

async function handleTranslateExcel(req, res) {
  if (!apiKey) {
    sendJson(res, 500, { error: "OPENAI_API_KEY is not set. Add it to .env before translating." });
    return;
  }

  const form = await readMultipartForm(req);
  const file = form.files.excelFile;
  const sourceLanguage = String(form.fields.sourceLanguage || "").trim();
  const targetLanguage = String(form.fields.targetLanguage || "").trim();
  const stringCount = Number(form.fields.stringCount || 0);
  const glossary = String(form.fields.glossary || "").trim();
  const instruction = String(form.fields.instruction || "").trim();

  if (!file?.content?.length) {
    sendJson(res, 400, { error: "Upload an .xlsx workbook first." });
    return;
  }

  if (!file.filename.toLowerCase().endsWith(".xlsx")) {
    sendJson(res, 400, { error: "Only .xlsx files are supported." });
    return;
  }

  if (!Number.isInteger(stringCount) || stringCount < 1) {
    sendJson(res, 400, { error: "Enter a valid string count." });
    return;
  }

  const jobId = randomUUID();
  const jobDir = join(uploadDir, jobId);
  const inputPath = join(jobDir, "input.xlsx");
  const outputPath = join(jobDir, "translated.xlsx");
  const applyPath = join(jobDir, "apply.json");

  await mkdir(jobDir, { recursive: true });

  try {
    await writeFile(inputPath, file.content);

    const extract = await runPythonWorker(["extract", inputPath, String(stringCount), sourceLanguage, targetLanguage]);
    if (!extract.rows.length) {
      sendJson(res, 400, { error: "No source strings were found in the workbook." });
      return;
    }

    const translations = await translateRows({
      rows: extract.rows,
      sourceLanguage,
      targetLanguage,
      stringCount,
      glossary,
      instruction,
    });

    await writeFile(
      applyPath,
      JSON.stringify({
        ...extract,
        targetLanguage,
        translations,
      }),
    );

    await runPythonWorker(["apply", inputPath, applyPath, outputPath]);

    const output = await readFile(outputPath);
    const safeName = basename(file.filename || "translations.xlsx").replace(/\.xlsx$/i, "");
    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${safeName}_translated.xlsx"`,
      "Content-Length": output.length,
    });
    res.end(output);
  } finally {
    rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function translateRows({ rows, sourceLanguage, targetLanguage, stringCount, glossary, instruction }) {
  const list = rows.map((row, index) => `${index + 1}. ${row.text}`).join("\n");
  const prompt = [
    instruction,
    "",
    `Source language: ${sourceLanguage}`,
    `Target language: ${targetLanguage}`,
    `Instruction field: Use glossary and translate all ${stringCount} strings accurately.`,
    "",
    "Glossary:",
    glossary || "(none)",
    "",
    "Return a JSON array of translated strings only. The array length must match the input count.",
    "Preserve placeholders, tags, variables, escape characters, line breaks, and exact source casing.",
    "",
    "Strings:",
    list,
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: [
        {
          role: "system",
          content: [
            {
              type: "input_text",
              text: "You are a game localization pipeline. Return valid JSON only.",
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: prompt,
            },
          ],
        },
      ],
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || "OpenAI API returned an error.");
  }

  const output = data.output_text || extractOutputText(data);
  const translations = parseJsonArray(output);

  if (translations.length !== rows.length) {
    throw new Error(`Expected ${rows.length} translations but received ${translations.length}.`);
  }

  return rows.map((row, index) => ({
    row: row.row,
    text: String(translations[index] ?? ""),
  }));
}

async function serveStatic(pathname, res) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = resolve(publicDir, `.${cleanPath}`);

  if (!filePath.startsWith(publicDir)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  if (!existsSync(filePath)) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  const ext = extname(filePath);
  const file = await readFile(filePath);
  res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
  res.end(file);
}

function runPythonWorker(args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(pythonPath, [join(root, "xlsx_worker.py"), ...args], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectRun);
    child.on("close", (code) => {
      if (code !== 0) {
        rejectRun(new Error(stderr || `Workbook processing failed with code ${code}.`));
        return;
      }

      try {
        resolveRun(stdout ? JSON.parse(stdout) : {});
      } catch {
        resolveRun({});
      }
    });
  });
}

async function readMultipartForm(req) {
  const contentType = req.headers["content-type"] || "";
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) throw new Error("Missing multipart boundary.");

  const boundary = Buffer.from(`--${boundaryMatch[1] || boundaryMatch[2]}`);
  const body = await readRawBody(req, 20 * 1024 * 1024);
  const parts = splitBuffer(body, boundary);
  const fields = {};
  const files = {};

  for (const part of parts) {
    const clean = trimCrlf(part);
    if (!clean.length || clean.equals(Buffer.from("--"))) continue;

    const headerEnd = clean.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd === -1) continue;

    const header = clean.subarray(0, headerEnd).toString("utf8");
    let content = clean.subarray(headerEnd + 4);
    content = trimCrlf(content);

    const name = header.match(/name="([^"]+)"/)?.[1];
    if (!name) continue;

    const filename = header.match(/filename="([^"]*)"/)?.[1];
    if (filename !== undefined) {
      files[name] = { filename, content };
    } else {
      fields[name] = content.toString("utf8");
    }
  }

  return { fields, files };
}

function readRawBody(req, limit) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        rejectBody(new Error("Upload is too large."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", rejectBody);
  });
}

function splitBuffer(buffer, separator) {
  const parts = [];
  let start = 0;
  let index = buffer.indexOf(separator, start);

  while (index !== -1) {
    if (index > start) parts.push(buffer.subarray(start, index));
    start = index + separator.length;
    index = buffer.indexOf(separator, start);
  }

  if (start < buffer.length) parts.push(buffer.subarray(start));
  return parts;
}

function trimCrlf(buffer) {
  let start = 0;
  let end = buffer.length;
  while (start < end && (buffer[start] === 13 || buffer[start] === 10)) start += 1;
  while (end > start && (buffer[end - 1] === 13 || buffer[end - 1] === 10)) end -= 1;
  return buffer.subarray(start, end);
}

function parseJsonArray(text) {
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    const match = text.match(/\[[\s\S]*\]/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      if (Array.isArray(parsed)) return parsed;
    }
  }
  throw new Error("The model did not return a valid JSON translation array.");
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function extractOutputText(data) {
  return (data.output || [])
    .flatMap((item) => item.content || [])
    .filter((content) => content.type === "output_text")
    .map((content) => content.text)
    .join("\n")
    .trim();
}

function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;

  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}
