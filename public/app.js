const languages = ["EN", "ID", "JA", "KO", "TH", "VI", "PT-BR", "RU", "TR", "HI", "BN", "ZH-CN", "EN_SS", "DE_SS"];

const form = document.querySelector("#translationForm");
const sourceSelect = form.elements.sourceLanguage;
const targetSelect = form.elements.targetLanguage;
const fileInput = document.querySelector("#excelFile");
const fileName = document.querySelector("#fileName");
const statusText = document.querySelector("#statusText");
const translateButton = document.querySelector("#translateButton");
const downloadLink = document.querySelector("#downloadLink");

for (const code of languages) {
  sourceSelect.append(new Option(code, code));
  targetSelect.append(new Option(code, code));
}
targetSelect.value = "ZH-CN";

fileInput.addEventListener("change", () => {
  fileName.textContent = fileInput.files[0]?.name || ".xlsx only";
  downloadLink.hidden = true;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus("Processing");
  translateButton.disabled = true;
  downloadLink.hidden = true;

  try {
    const response = await fetch("/api/translate-excel", {
      method: "POST",
      body: new FormData(form),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Translation failed");
    }

    const blob = await response.blob();
    const name = buildDownloadName(fileInput.files[0]?.name || "translations.xlsx");
    const url = URL.createObjectURL(blob);

    downloadLink.href = url;
    downloadLink.download = name;
    downloadLink.hidden = false;
    downloadLink.textContent = `Download ${name}`;
    setStatus("Complete");
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    translateButton.disabled = false;
  }
});

function setStatus(message, isError = false) {
  statusText.textContent = message;
  statusText.classList.toggle("error", isError);
}

function buildDownloadName(name) {
  return name.replace(/\.xlsx$/i, "") + "_translated.xlsx";
}
