"use strict";

const DATABASE_NAME = "one-meal-food-diary";
const DATABASE_VERSION = 1;
const STORE_NAME = "entries";
const BODY_PROGRESS_TYPE = "body-progress";
const MAX_BODY_DAYS = 30;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1600;
const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const elements = {
  count: document.getElementById("diary-count"),
  calories: document.getElementById("diary-calories"),
  date: document.getElementById("diary-date"),
  empty: document.getElementById("diary-empty"),
  form: document.getElementById("diary-form"),
  grid: document.getElementById("diary-grid"),
  image: document.getElementById("diary-image"),
  meal: document.getElementById("diary-meal"),
  note: document.getElementById("diary-note"),
  preview: document.getElementById("diary-preview"),
  quantity: document.getElementById("diary-quantity"),
  quantityUnit: document.getElementById("diary-quantity-unit"),
  save: document.getElementById("diary-save"),
  status: document.getElementById("diary-status"),
  bodyComparison: document.getElementById("body-comparison"),
  bodyComparisonImages: document.getElementById("body-comparison-images"),
  bodyComparisonPrompt: document.getElementById("body-comparison-prompt"),
  bodyCount: document.getElementById("body-count"),
  bodyDate: document.getElementById("body-date"),
  bodyDateRange: document.getElementById("body-date-range"),
  bodyEmpty: document.getElementById("body-empty"),
  bodyForm: document.getElementById("body-progress-form"),
  bodyImage: document.getElementById("body-image"),
  bodyNote: document.getElementById("body-note"),
  bodyPreview: document.getElementById("body-preview"),
  bodyProgressBar: document.getElementById("body-progress-bar"),
  bodyProgressSummary: document.getElementById("body-progress-summary"),
  bodyReset: document.getElementById("body-reset"),
  bodySave: document.getElementById("body-save"),
  bodyStatus: document.getElementById("body-status"),
  bodyTimeline: document.getElementById("body-timeline"),
};

let database;
let previewUrl;
let bodyPreviewUrl;

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("is-error", isError);
}

function setBodyStatus(message, isError = false) {
  elements.bodyStatus.textContent = message;
  elements.bodyStatus.classList.toggle("is-error", isError);
}

function localDateValue() {
  const today = new Date();
  today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  return today.toISOString().slice(0, 10);
}

function openDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("이 브라우저는 음식 기록 저장을 지원하지 않아요."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const storeDatabase = request.result;
      if (!storeDatabase.objectStoreNames.contains(STORE_NAME)) {
        storeDatabase.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => {
      database = request.result;
      database.onversionchange = () => {
        database.close();
        setStatus("음식 기록 저장소가 업데이트됐어요. 페이지를 새로고침해 주세요.", true);
        setBodyStatus("사진 기록 저장소가 업데이트됐어요. 페이지를 새로고침해 주세요.", true);
        elements.save.disabled = true;
        elements.bodySave.disabled = true;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("음식 기록 저장소를 열지 못했어요."));
    request.onblocked = () => reject(new Error("다른 탭에서 음식 기록 저장소를 사용 중이에요. 해당 탭을 닫고 다시 시도해 주세요."));
  });
}

function optimizeImage(file) {
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    return Promise.reject(new Error("JPG, PNG, WebP 형식의 사진만 올릴 수 있어요."));
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return Promise.reject(new Error("사진은 12MB 이하로 올려 주세요."));
  }
  if (typeof createImageBitmap !== "function") {
    return Promise.reject(new Error("이 브라우저는 사진 크기 조정을 지원하지 않아요."));
  }

  return createImageBitmap(file).then((bitmap) => {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      throw new Error("사진을 처리할 수 없어요. 다른 이미지 파일을 선택해 주세요.");
    }

    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("사진을 저장할 형식으로 변환하지 못했어요."));
          return;
        }
        resolve(blob);
      }, "image/jpeg", 0.84);
    });
  }).catch((error) => {
    if (error instanceof Error && error.message) throw error;
    throw new Error("사진을 열지 못했어요. 파일을 확인한 뒤 다시 시도해 주세요.");
  });
}

function addEntry(entry) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).add(entry);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("음식 기록을 저장하지 못했어요."));
    transaction.onabort = () => reject(transaction.error || new Error("음식 기록 저장이 취소됐어요."));
  });
}

function getEntries(recordType = "food") {
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE_NAME, "readonly")
      .objectStore(STORE_NAME)
      .getAll();
    request.onsuccess = () => resolve(request.result.filter((entry) =>
      recordType === BODY_PROGRESS_TYPE
        ? entry.recordType === BODY_PROGRESS_TYPE
        : entry.recordType !== BODY_PROGRESS_TYPE));
    request.onerror = () => reject(request.error || new Error("저장된 음식 기록을 읽지 못했어요."));
  });
}

function deleteEntry(id) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("음식 기록을 삭제하지 못했어요."));
    transaction.onabort = () => reject(transaction.error || new Error("음식 기록 삭제가 취소됐어요."));
  });
}

function clearEntries(recordType) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const objectStore = transaction.objectStore(STORE_NAME);
    const request = objectStore.getAll();
    request.onsuccess = () => {
      for (const entry of request.result) {
        if (entry.recordType === recordType) objectStore.delete(entry.id);
      }
    };
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("사진 기록을 초기화하지 못했어요."));
    transaction.onabort = () => reject(transaction.error || new Error("사진 기록 초기화가 취소됐어요."));
  });
}

function formatDate(dateValue) {
  const [year, month, day] = dateValue.split("-").map(Number);
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" })
    .format(new Date(year, month - 1, day, 12));
}

function addDays(dateValue, numberOfDays) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + numberOfDays));
  return date.toISOString().slice(0, 10);
}

function formatNumber(value) {
  return new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 }).format(value);
}

function mealLabel(value) {
  const labels = {
    breakfast: "아침",
    lunch: "점심",
    dinner: "저녁",
    snack: "간식",
  };
  return labels[value] || "식사";
}

function createEntryCard(entry) {
  const card = document.createElement("article");
  card.className = "diary-entry";

  const image = document.createElement("img");
  image.className = "diary-entry-image";
  image.alt = `${formatDate(entry.date)} ${mealLabel(entry.meal)} 음식 사진`;
  image.loading = "lazy";
  const objectUrl = URL.createObjectURL(entry.image);
  image.src = objectUrl;
  image.addEventListener("load", () => URL.revokeObjectURL(objectUrl), { once: true });
  image.addEventListener("error", () => URL.revokeObjectURL(objectUrl), { once: true });

  const body = document.createElement("div");
  body.className = "diary-entry-body";
  const metadata = document.createElement("div");
  metadata.className = "diary-entry-meta";
  const date = document.createElement("time");
  date.dateTime = entry.date;
  date.textContent = formatDate(entry.date);
  const meal = document.createElement("span");
  meal.className = "meal-tag";
  meal.textContent = mealLabel(entry.meal);
  metadata.append(date, meal);

  const nutrition = document.createElement("p");
  nutrition.className = "diary-entry-nutrition";
  const nutritionDetails = [];
  if (Number.isFinite(entry.calories)) {
    nutritionDetails.push(`${formatNumber(entry.calories)} kcal`);
  }
  if (Number.isFinite(entry.quantity)) {
    nutritionDetails.push(`${formatNumber(entry.quantity)} ${entry.quantityUnit || "인분"}`);
  }
  nutrition.textContent = nutritionDetails.length
    ? nutritionDetails.join(" · ")
    : "열량·먹은 양 미입력";

  const note = document.createElement("p");
  note.className = "diary-entry-note";
  note.textContent = entry.note || "메모 없음";
  const remove = document.createElement("button");
  remove.className = "text-button diary-delete";
  remove.type = "button";
  remove.dataset.entryId = String(entry.id);
  remove.textContent = "삭제";
  remove.setAttribute("aria-label", `${formatDate(entry.date)} ${mealLabel(entry.meal)} 기록 삭제`);
  body.append(metadata, nutrition, note, remove);
  card.append(image, body);
  return card;
}

async function renderEntries() {
  const entries = await getEntries();
  entries.sort((first, second) =>
    second.date.localeCompare(first.date) || second.id - first.id);
  elements.grid.replaceChildren(...entries.map(createEntryCard));
  elements.count.textContent = `${entries.length}개`;
  elements.empty.hidden = entries.length > 0;
  elements.grid.hidden = entries.length === 0;
}

function attachStoredImage(imageElement, imageBlob) {
  const objectUrl = URL.createObjectURL(imageBlob);
  imageElement.src = objectUrl;
  const releaseObjectUrl = () => URL.revokeObjectURL(objectUrl);
  imageElement.addEventListener("load", releaseObjectUrl, { once: true });
  imageElement.addEventListener("error", releaseObjectUrl, { once: true });
}

function createBodyDayCard(dayNumber, dateValue, entry) {
  const card = document.createElement("article");
  card.className = entry ? "body-day" : "body-day is-empty";

  const media = document.createElement("div");
  media.className = "body-day-media";
  if (entry) {
    const image = document.createElement("img");
    image.className = "body-day-image";
    image.alt = `${dayNumber}일차 몸 변화 사진`;
    image.loading = "lazy";
    attachStoredImage(image, entry.image);
    media.append(image);

    const remove = document.createElement("button");
    remove.className = "text-button body-day-delete";
    remove.type = "button";
    remove.dataset.bodyEntryId = String(entry.id);
    remove.textContent = "삭제";
    remove.setAttribute("aria-label", `${dayNumber}일차 사진 기록 삭제`);
    media.append(remove);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "body-day-placeholder";
    const dayLabel = document.createElement("strong");
    dayLabel.textContent = `${dayNumber}일차`;
    const emptyLabel = document.createElement("span");
    emptyLabel.textContent = "기록 전";
    placeholder.append(dayLabel, emptyLabel);
    media.append(placeholder);
  }

  const details = document.createElement("div");
  details.className = "body-day-details";
  const metadata = document.createElement("div");
  metadata.className = "body-day-meta";
  const dayLabel = document.createElement("strong");
  dayLabel.textContent = `${dayNumber}일차`;
  const date = document.createElement("time");
  date.dateTime = dateValue;
  date.textContent = formatDate(dateValue);
  metadata.append(dayLabel, date);
  details.append(metadata);
  if (entry && entry.note) {
    const note = document.createElement("p");
    note.className = "body-day-note";
    note.textContent = entry.note;
    details.append(note);
  }

  card.append(media, details);
  return card;
}

function createComparisonFigure(entry, label) {
  const figure = document.createElement("figure");
  figure.className = "body-comparison-figure";
  const image = document.createElement("img");
  image.className = "body-comparison-image";
  image.alt = `${label} 몸 변화 사진`;
  attachStoredImage(image, entry.image);
  const caption = document.createElement("figcaption");
  caption.textContent = `${label} · ${formatDate(entry.date)}`;
  figure.append(image, caption);
  return figure;
}

function findNextBodyDate(startDate, endDate, today, entries) {
  const recordedDates = new Set(entries.map((entry) => entry.date));
  for (let day = 0; day < MAX_BODY_DAYS; day += 1) {
    const date = addDays(startDate, day);
    if (date > endDate || date > today) break;
    if (!recordedDates.has(date)) return date;
  }
  return null;
}

async function renderBodyProgress() {
  const entries = await getEntries(BODY_PROGRESS_TYPE);
  entries.sort((first, second) =>
    first.date.localeCompare(second.date) || first.id - second.id);

  elements.bodyCount.textContent = `${entries.length} / ${MAX_BODY_DAYS}일`;
  elements.bodyProgressBar.value = entries.length;
  elements.bodyProgressSummary.hidden = entries.length === 0;
  elements.bodyEmpty.hidden = entries.length > 0;
  elements.bodyReset.hidden = entries.length === 0;
  elements.bodyTimeline.hidden = entries.length === 0;

  const today = localDateValue();
  elements.bodyDate.max = today;
  if (entries.length === 0) {
    elements.bodyDate.removeAttribute("min");
    elements.bodyDate.value = today;
    elements.bodySave.disabled = false;
    elements.bodyComparison.hidden = true;
    elements.bodyComparisonPrompt.hidden = true;
    elements.bodyTimeline.replaceChildren();
    return;
  }

  const startDate = entries[0].date;
  const endDate = addDays(startDate, MAX_BODY_DAYS - 1);
  const latestAllowedDate = endDate < today ? endDate : today;
  elements.bodyDate.min = startDate;
  elements.bodyDate.max = latestAllowedDate;
  elements.bodyDateRange.textContent = `${formatDate(startDate)} ~ ${formatDate(endDate)}`;

  const nextAvailableDate = findNextBodyDate(startDate, endDate, today, entries);
  elements.bodyDate.value = nextAvailableDate || latestAllowedDate;
  elements.bodySave.disabled = entries.length >= MAX_BODY_DAYS || !nextAvailableDate;

  const entriesByDate = new Map(entries.map((entry) => [entry.date, entry]));
  const timeline = [];
  for (let day = 0; day < MAX_BODY_DAYS; day += 1) {
    const dateValue = addDays(startDate, day);
    timeline.push(createBodyDayCard(day + 1, dateValue, entriesByDate.get(dateValue)));
  }
  elements.bodyTimeline.replaceChildren(...timeline);

  elements.bodyComparison.hidden = entries.length < 2;
  elements.bodyComparisonPrompt.hidden = entries.length !== 1;
  elements.bodyComparisonImages.replaceChildren();
  if (entries.length >= 2) {
    elements.bodyComparisonImages.append(
      createComparisonFigure(entries[0], "시작 사진"),
      createComparisonFigure(entries[entries.length - 1], "최근 사진"),
    );
  }
}

elements.image.addEventListener("change", () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  elements.preview.hidden = true;

  const file = elements.image.files[0];
  if (!file) return;
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    elements.image.value = "";
    setStatus("JPG, PNG, WebP 형식의 사진만 올릴 수 있어요.", true);
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    elements.image.value = "";
    setStatus("사진은 12MB 이하로 올려 주세요.", true);
    return;
  }

  previewUrl = URL.createObjectURL(file);
  elements.preview.src = previewUrl;
  elements.preview.hidden = false;
  setStatus("사진을 선택했어요. 내용을 확인하고 기록을 저장해 주세요.");
});

elements.bodyImage.addEventListener("change", () => {
  if (bodyPreviewUrl) URL.revokeObjectURL(bodyPreviewUrl);
  bodyPreviewUrl = undefined;
  elements.bodyPreview.hidden = true;

  const file = elements.bodyImage.files[0];
  if (!file) return;
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    elements.bodyImage.value = "";
    setBodyStatus("JPG, PNG, WebP 형식의 사진만 올릴 수 있어요.", true);
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    elements.bodyImage.value = "";
    setBodyStatus("사진은 12MB 이하로 올려 주세요.", true);
    return;
  }

  bodyPreviewUrl = URL.createObjectURL(file);
  elements.bodyPreview.src = bodyPreviewUrl;
  elements.bodyPreview.hidden = false;
  setBodyStatus("사진을 선택했어요. 날짜와 메모를 확인하고 저장해 주세요.");
});

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = elements.image.files[0];
  if (!file) {
    setStatus("기록할 음식 사진을 선택해 주세요.", true);
    return;
  }

  const caloriesText = elements.calories.value.trim();
  const calories = caloriesText ? Number(caloriesText) : null;
  if (calories !== null && (!Number.isInteger(calories) || calories < 0 || calories > 10000)) {
    setStatus("열량은 0~10,000kcal 사이의 정수로 입력해 주세요.", true);
    return;
  }
  const quantityText = elements.quantity.value.trim();
  const quantity = quantityText ? Number(quantityText) : null;
  if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000)) {
    setStatus("먹은 양은 0보다 크고 10,000 이하로 입력해 주세요.", true);
    return;
  }

  elements.save.disabled = true;
  setStatus("사진을 정리해 기록을 저장하고 있어요.");
  try {
    const image = await optimizeImage(file);
    await addEntry({
      date: elements.date.value,
      meal: elements.meal.value,
      calories,
      quantity,
      quantityUnit: quantity === null ? null : elements.quantityUnit.value,
      note: elements.note.value.trim(),
      image,
      createdAt: Date.now(),
    });
    elements.form.reset();
    elements.date.value = localDateValue();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    elements.preview.removeAttribute("src");
    elements.preview.hidden = true;
    await renderEntries();
    setStatus("음식 기록을 이 기기에 저장했어요.");
  } catch (error) {
    setStatus(error.message || "음식 기록을 저장하지 못했어요.", true);
  } finally {
    elements.save.disabled = false;
  }
});

elements.grid.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-entry-id]");
  if (!button) return;
  if (!window.confirm("이 음식 기록을 삭제할까요?")) return;

  button.disabled = true;
  try {
    await deleteEntry(Number(button.dataset.entryId));
    await renderEntries();
    setStatus("음식 기록을 삭제했어요.");
  } catch (error) {
    button.disabled = false;
    setStatus(error.message || "음식 기록을 삭제하지 못했어요.", true);
  }
});

elements.bodyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = elements.bodyImage.files[0];
  if (!file) {
    setBodyStatus("기록할 사진을 선택해 주세요.", true);
    return;
  }

  elements.bodySave.disabled = true;
  let progressRendered = false;
  setBodyStatus("사진을 정리해 30일 기록에 저장하고 있어요.");
  try {
    const existingEntries = await getEntries(BODY_PROGRESS_TYPE);
    existingEntries.sort((first, second) => first.date.localeCompare(second.date));
    if (existingEntries.length >= MAX_BODY_DAYS) {
      throw new Error("30일 사진 기록이 모두 찼어요. 초기화하거나 기존 사진을 삭제한 뒤 다시 시작해 주세요.");
    }

    const dateValue = elements.bodyDate.value;
    const today = localDateValue();
    if (!dateValue || dateValue > today) {
      throw new Error("오늘 또는 이전 날짜를 선택해 주세요.");
    }
    if (existingEntries.some((entry) => entry.date === dateValue)) {
      throw new Error("이 날짜의 사진은 이미 기록되어 있어요. 다른 날짜를 선택해 주세요.");
    }

    const startDate = existingEntries.length
      ? existingEntries[0].date
      : dateValue;
    const endDate = addDays(startDate, MAX_BODY_DAYS - 1);
    if (dateValue < startDate || dateValue > endDate) {
      throw new Error(`사진은 ${formatDate(startDate)}부터 ${formatDate(endDate)} 사이의 날짜로 기록해 주세요.`);
    }

    const image = await optimizeImage(file);
    await addEntry({
      recordType: BODY_PROGRESS_TYPE,
      date: dateValue,
      note: elements.bodyNote.value.trim(),
      image,
      createdAt: Date.now(),
    });
    elements.bodyForm.reset();
    elements.bodyDate.max = localDateValue();
    if (bodyPreviewUrl) URL.revokeObjectURL(bodyPreviewUrl);
    bodyPreviewUrl = undefined;
    elements.bodyPreview.removeAttribute("src");
    elements.bodyPreview.hidden = true;
    await renderBodyProgress();
    progressRendered = true;
    setBodyStatus("30일 사진 기록을 이 기기에 저장했어요.");
  } catch (error) {
    setBodyStatus(error.message || "사진 기록을 저장하지 못했어요.", true);
  } finally {
    if (!progressRendered) elements.bodySave.disabled = false;
  }
});

elements.bodyTimeline.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-body-entry-id]");
  if (!button) return;
  if (!window.confirm("이 날짜의 몸 변화 사진을 삭제할까요?")) return;

  button.disabled = true;
  try {
    await deleteEntry(Number(button.dataset.bodyEntryId));
    await renderBodyProgress();
    setBodyStatus("몸 변화 사진 기록을 삭제했어요.");
  } catch (error) {
    button.disabled = false;
    setBodyStatus(error.message || "사진 기록을 삭제하지 못했어요.", true);
  }
});

elements.bodyReset.addEventListener("click", async () => {
  if (!window.confirm("30일 몸 변화 사진과 메모를 모두 삭제할까요?")) return;

  elements.bodyReset.disabled = true;
  try {
    await clearEntries(BODY_PROGRESS_TYPE);
    await renderBodyProgress();
    elements.bodyForm.reset();
    elements.bodyDate.value = localDateValue();
    if (bodyPreviewUrl) URL.revokeObjectURL(bodyPreviewUrl);
    bodyPreviewUrl = undefined;
    elements.bodyPreview.removeAttribute("src");
    elements.bodyPreview.hidden = true;
    setBodyStatus("30일 사진 기록을 모두 삭제했어요. 새 기록을 시작할 수 있어요.");
  } catch (error) {
    setBodyStatus(error.message || "사진 기록을 초기화하지 못했어요.", true);
  } finally {
    elements.bodyReset.disabled = false;
  }
});

async function initializeDiary() {
  elements.date.value = localDateValue();
  elements.bodyDate.value = localDateValue();
  try {
    database = await openDatabase();
    await renderEntries();
    await renderBodyProgress();
    elements.save.disabled = false;
  } catch (error) {
    elements.save.disabled = true;
    elements.bodySave.disabled = true;
    setStatus(error.message || "음식 기록을 불러오지 못했어요.", true);
    setBodyStatus(error.message || "사진 기록을 불러오지 못했어요.", true);
  }
}

initializeDiary();
