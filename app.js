const STORAGE_KEY = "one-meal:daily-check-in";
const RESTAURANT_REVIEWS_KEY = "one-meal:restaurant-reviews:v1";
const RESTAURANT_RANKING_KEY = "one-meal:last-nearby-search:v1";

const MEALS = {
  breakfast: { label: "아침", emoji: "🌤️" },
  lunch: { label: "점심", emoji: "☀️" },
  dinner: { label: "저녁", emoji: "🌙" },
};

const WEATHER_FOODS = {
  warm: {
    name: "따뜻한 수프",
    image: "/assets/food/warm-soup.jpg",
    alt: "그릇에 담긴 따뜻한 호박 수프 사진",
  },
  fresh: {
    name: "산뜻한 채소 샐러드",
    image: "/assets/food/fresh-salad.jpg",
    alt: "신선한 채소와 과일을 곁들인 샐러드 사진",
  },
  balanced: {
    name: "채소와 단백질을 곁들인 균형식",
    image: "/assets/food/balanced-meal.jpg",
    alt: "채소와 단백질을 곁들인 한 끼 사진",
  },
};

const RESTAURANT_CATEGORIES = [
  { id: "korean", label: "한식" },
  { id: "japanese", label: "일식" },
  { id: "chinese", label: "중식" },
  { id: "western", label: "양식" },
  { id: "quick", label: "분식·패스트푸드" },
  { id: "cafe", label: "카페·디저트" },
  { id: "other", label: "기타" },
];

const DAY_INDEX = { Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6, Su: 0 };

const elements = {
  date: document.querySelector("#today-date"),
  mealTabs: [...document.querySelectorAll(".meal-tab")],
  sleep: document.querySelector("#sleep-hours"),
  notes: document.querySelector("#health-notes"),
  healthPresets: [...document.querySelectorAll(".health-preset")],
  healthGuidanceText: document.querySelector("#health-guidance-text"),
  healthGuidanceChips: document.querySelector("#health-guidance-chips"),
  heroFoodImage: document.querySelector("#weather-food-hero"),
  heroFoodCaption: document.querySelector("#weather-food-caption"),
  recommendationFoodImage: document.querySelector("#recommendation-food-image"),
  temperature: document.querySelector("#temperature"),
  weatherCondition: document.querySelector("#weather-condition"),
  weatherLocation: document.querySelector("#weather-location"),
  weatherIcon: document.querySelector("#weather-icon"),
  weatherNote: document.querySelector("#weather-note"),
  findButton: document.querySelector("#find-button"),
  searchRadius: document.querySelector("#search-radius"),
  restaurantCategories: [...document.querySelectorAll('input[name="restaurant-category"]')],
  regionQuery: document.querySelector("#region-query"),
  regionSearchButton: document.querySelector("#region-search-button"),
  regionResults: document.querySelector("#region-results"),
  quickRegions: [...document.querySelectorAll(".quick-region-button")],
  status: document.querySelector("#status-message"),
  restaurantList: document.querySelector("#restaurant-list"),
  recommendationIntro: document.querySelector("#recommendation-intro"),
  reasonChips: document.querySelector("#reason-chips"),
  openBadge: document.querySelector(".open-badge"),
  locationMap: document.querySelector("#location-map"),
  mapPlaceholder: document.querySelector("#map-placeholder"),
};

let selectedMeal = "lunch";
let currentWeather = null;
let restaurants = [];
let localSearchRestaurants = [];
let restaurantReviews = {};
let geocodedLocations = [];
let lastGeocodeRequestAt = 0;
let locationMap = null;
let locationMarker = null;
let restaurantMarkers = [];
let searchRadiusCircle = null;

function getLocalDayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("is-error", isError);
}

async function fetchLocalJson(url, options = {}, timeoutMs = 20000) {
  if (window.location.protocol === "file:") {
    throw new Error("index.html을 직접 열지 말고 PowerShell에서 python server.py를 실행한 뒤 http://127.0.0.1:8080 으로 접속해 주세요.");
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      const requestLabel = url.includes("/api/overpass")
        ? "주변 음식점 검색"
        : url.includes("/api/geocode")
          ? "지역 검색"
          : "검색";
      throw new Error(`${requestLabel} 응답 시간이 초과됐어요. 검색 반경을 줄이거나 잠시 후 다시 시도해 주세요.`);
    }
    throw new Error("앱 서버에 연결할 수 없어요. PowerShell에서 python server.py를 실행했는지 확인해 주세요.");
  } finally {
    window.clearTimeout(timeout);
  }

  let result;
  try {
    result = await response.json();
  } catch {
    if (response.status === 404) {
      throw new Error("검색 중계 서버를 찾지 못했어요. Live Server 대신 python server.py로 실행해 주세요.");
    }
    throw new Error(`검색 서버가 JSON이 아닌 응답을 보냈어요 (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(result.error || `검색 요청이 실패했어요 (HTTP ${response.status}).`);
  }
  return result;
}

function readDailyCheckIn() {
  try {
    const stored = localStorage.getItem(`${STORAGE_KEY}:${getLocalDayKey()}`);
    if (!stored) return {};
    const data = JSON.parse(stored);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("저장된 컨디션 정보의 형식이 올바르지 않습니다.");
    }
    return data;
  } catch (error) {
    setStatus(`오늘의 기록을 불러오지 못했어요: ${error.message}`, true);
    return {};
  }
}

function saveDailyCheckIn() {
  const sleep = elements.sleep.value;
  const parsedSleep = sleep === "" ? "" : Number(sleep);
  if (parsedSleep !== "" && (!Number.isFinite(parsedSleep) || parsedSleep < 0 || parsedSleep > 24)) {
    setStatus("수면 시간은 0시간에서 24시간 사이로 입력해 주세요.", true);
    return;
  }

  const data = {
    sleep: parsedSleep,
    notes: elements.notes.value.trim(),
    meal: selectedMeal,
  };
  try {
    localStorage.setItem(`${STORAGE_KEY}:${getLocalDayKey()}`, JSON.stringify(data));
    setStatus("오늘의 컨디션을 이 기기에 저장했어요.");
    renderHealthGuidance();
    renderReasons();
    renderRecommendations();
  } catch (error) {
    setStatus(`기록을 저장하지 못했어요: ${error.message}`, true);
  }
}

function readRestaurantReviews() {
  try {
    const stored = localStorage.getItem(RESTAURANT_REVIEWS_KEY);
    if (!stored) return {};
    const reviews = JSON.parse(stored);
    if (!reviews || typeof reviews !== "object" || Array.isArray(reviews)) {
      throw new Error("저장된 리뷰 형식이 올바르지 않습니다.");
    }
    for (const review of Object.values(reviews)) {
      if (
        !review ||
        !Number.isInteger(review.rating) ||
        review.rating < 1 ||
        review.rating > 5 ||
        typeof review.comment !== "string"
      ) {
        throw new Error("저장된 리뷰 형식이 올바르지 않습니다.");
      }
    }
    return reviews;
  } catch (error) {
    setStatus(`기기 리뷰를 불러오지 못했어요: ${error.message}`, true);
    return {};
  }
}

function saveRestaurantReview(placeId, form) {
  const formData = new FormData(form);
  const rating = Number(formData.get("rating"));
  const comment = String(formData.get("comment") || "").trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length > 300) {
    setStatus("별점은 1~5점으로 선택하고 리뷰는 300자 이내로 작성해 주세요.", true);
    return;
  }

  const updatedReviews = {
    ...restaurantReviews,
    [placeId]: { rating, comment },
  };
  try {
    localStorage.setItem(RESTAURANT_REVIEWS_KEY, JSON.stringify(updatedReviews));
    restaurantReviews = updatedReviews;
    renderRecommendations();
    setStatus("리뷰와 별점을 이 기기에 저장하고 카테고리 순위를 업데이트했어요.");
  } catch (error) {
    setStatus(`리뷰를 저장하지 못했어요: ${error.message}`, true);
  }
}

function renderHealthGuidance() {
  const sleep = Number(elements.sleep.value);
  const notes = elements.notes.value.trim();
  const normalizedNotes = notes.toLowerCase();
  const suggestions = new Map();
  let matchedHealthNote = false;

  if (elements.sleep.value && Number.isFinite(sleep) && sleep < 6) {
    suggestions.set("단백질", "수면 시간이 짧다면 달걀·두부·생선·콩류의 단백질과 귀리·고구마 같은 복합 탄수화물로 든든하게 시작해 보세요.");
    suggestions.set("수분", "카페인과 당분을 과하게 늘리기보다 물을 충분히 마시고 규칙적으로 식사해 보세요.");
  } else if (elements.sleep.value && Number.isFinite(sleep) && sleep >= 6) {
    suggestions.set("균형 영양", "단백질 1가지와 채소·통곡물·과일을 한 끼에 골고루 곁들이면 균형 잡힌 식사가 쉬워요.");
  }

  if (/단백질|근육|protein/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("단백질", "달걀, 두부, 생선, 닭고기, 콩류를 매 끼리 조금씩 나눠 섭취하면 채우기 좋아요.");
  }
  if (/나트륨|짠|염분|소금|혈압/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("저나트륨", "국물·가공식품·소스는 줄이고, 양배추·오이·버섯 같은 채소와 레몬·마늘·허브로 맛을 더해 보세요.");
  }
  if (/채소|식이섬유|변비|야채/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("식이섬유", "데친 채소, 해조류, 사과, 귀리, 고구마, 콩류를 더해 식이섬유를 천천히 늘려보세요.");
  }
  if (/철분|빈혈/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("철분", "소고기·달걀·두부·콩류와 딸기·키위·파프리카 같은 비타민 C 식품을 함께 먹는 식단 예시를 참고해 보세요. 빈혈이 의심되거나 진단받았다면 검사와 의료진 안내가 우선이에요.");
  }
  if (/칼슘|뼈/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("칼슘", "우유나 요거트가 맞지 않으면 두부, 연어 통조림, 멸치, 케일 같은 식품도 선택해 볼 수 있어요.");
  }
  if (/비타민|면역/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("비타민", "제철 과일과 여러 색 채소를 다양하게 곁들이고, 비타민 보충제보다 식사로 먼저 챙겨보세요.");
  }
  if (/수분|목마|탈수/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("수분", "물을 조금씩 자주 마시고 수분 많은 오이, 토마토, 수박을 식사에 더해보세요.");
  }
  if (/피곤|기운|무기력|간식/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("기력 영양", "단순히 당분만 섭취하기보다 단백질과 복합 탄수화물, 그리고 비타민이 풍부한 채소를 함께 챙겨보세요.");
  }
  if (/트러블|여드름|아프다|피부/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("피부 균형", "파프리카·당근·토마토 같은 채소와 통곡물·생선·두부를 곁들인 균형 식사를 참고해 보세요. 음식이 피부 질환을 치료하지는 않으며, 증상이 지속되면 진료를 받아보세요.");
  }
  if (/졸리|졸림|잠이 몰|수면 부족|잠 부족/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("충분한 수면", "늦은 카페인과 과식을 줄이고, 저녁은 밥·귀리 같은 곡물에 달걀·두부와 익힌 채소를 곁들인 가벼운 식사를 참고해 보세요. 음식만으로 수면 문제를 해결할 수는 없어요.");
  }
  if (/신장|콩팥|크레아티닌|투석|신부전/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("신장 식단", "신장 질환은 단계와 검사 결과에 따라 채소·과일·수분·단백질 제한이 달라 특정 식품을 일괄 추천하기 어려워요. 신장내과 의사나 신장영양사의 식단 안내를 따라 주세요.");
  }
  if (/생리|월경|생리통|빈혈/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("생리 영양", "소고기·조개·간·두부·콩·시금치 같은 철분 식품과 딸기·파프리카·키위의 비타민 C를 함께 먹으면 철분 섭취에 도움이 될 수 있어요. 증상이 심하거나 출혈이 늘면 철분 보충제를 자의로 늘리지 말고 산부인과 상담을 권장해요.");
  }
  if (/소화|더부룩|속쓰림|속이|위장|복통|설사/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("속 편한 식사", "잘 맞는다면 죽·밥과 달걀·두부, 익힌 애호박·당근처럼 담백한 음식을 소량 선택해 보세요. 증상이 계속되거나 심하면 진료를 받아보세요.");
  }
  if (/혈당|당뇨/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("혈당 식사 참고", "귀리·현미 같은 곡물에 잎채소·브로콜리와 달걀·두부·생선을 곁들인 균형식 예시를 참고해 보세요. 당뇨 진단이나 혈당 관련 약을 복용 중이면 담당 의료진의 식사 지침을 우선해 주세요.");
  }
  if (/콜레스테롤|중성지방|지질/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("균형 지방", "귀리·콩·채소와 견과류 또는 생선을 식사에 다양하게 곁들이는 방법을 참고해 보세요. 알레르기와 개인 식단 지침이 있다면 그에 맞춰 선택해 주세요.");
  }
  if (/알레르기|알러지/.test(normalizedNotes)) {
    matchedHealthNote = true;
    suggestions.set("알레르기 확인", "알레르기가 있는 식품은 추천 목록에서 제외하고 식당에 교차 접촉 가능성도 확인해 주세요. 심한 알레르기는 의료진의 응급 대처 지침을 따르세요.");
  }
  if (notes && !matchedHealthNote) {
    suggestions.set("식사 예시", "메모만으로 맞는 식품을 특정하기 어려워요. 잘 맞는 범위에서 달걀·두부 같은 단백질과 익힌 채소, 밥이나 귀리를 곁들인 균형 식사를 참고해 보세요.");
  }

  elements.healthGuidanceChips.replaceChildren();
  if (suggestions.size === 0) {
    elements.healthGuidanceText.textContent = "수면 시간과 건강 메모를 입력하면 필요한 영양소와 좋은 식품 예시를 추천해 드려요.";
    const defaultChip = document.createElement("span");
    defaultChip.className = "health-guidance-chip";
    defaultChip.textContent = "단백질 · 채소 · 수분";
    elements.healthGuidanceChips.append(defaultChip);
    return;
  }

  elements.healthGuidanceText.textContent = [...suggestions.values()].slice(0, 3).join(" ");
  for (const nutrient of suggestions.keys()) {
    const chip = document.createElement("span");
    chip.className = "health-guidance-chip";
    chip.textContent = nutrient;
    elements.healthGuidanceChips.append(chip);
  }
}

function initializeCheckIn() {
  const data = readDailyCheckIn();
  if (Number.isFinite(data.sleep) && data.sleep >= 0 && data.sleep <= 24) {
    elements.sleep.value = String(data.sleep);
  }
  if (typeof data.notes === "string") elements.notes.value = data.notes.slice(0, 240);
  if (MEALS[data.meal]) selectedMeal = data.meal;
  updateMealTabs();
}

function updateActiveHealthPreset() {
  const notes = elements.notes.value.trim();
  for (const button of elements.healthPresets) {
    button.classList.toggle("is-active", notes === button.dataset.health);
  }
}

function updateMealTabs() {
  for (const tab of elements.mealTabs) {
    const active = tab.dataset.meal === selectedMeal;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-pressed", String(active));
  }
}

function weatherDetails(code, temperature) {
  if (code === 0) return { label: "맑음", icon: "☀️", note: "맑은 날엔 산뜻한 한 끼가 잘 어울려요." };
  if ([1, 2].includes(code)) return { label: "구름 조금", icon: "⛅", note: "가벼운 산책 후 기분 좋은 식사를 즐겨보세요." };
  if (code === 3) return { label: "흐림", icon: "☁️", note: "포근하고 든든한 메뉴를 찾아볼게요." };
  if (code >= 51 && code <= 67) return { label: "비", icon: "🌧️", note: "비 오는 날 생각나는 따뜻한 메뉴를 살펴볼게요." };
  if (code >= 71 && code <= 77) return { label: "눈", icon: "🌨️", note: "추운 날씨에 어울리는 따뜻한 한 끼를 찾아볼게요." };
  if (code >= 80 && code <= 82) return { label: "소나기", icon: "🌦️", note: "비를 피해 가까운 식당에서 따뜻하게 먹어봐요." };
  if (code >= 95) return { label: "뇌우", icon: "⛈️", note: "이동할 땐 날씨를 살피고 가까운 곳을 찾아보세요." };
  if (temperature >= 28) return { label: "더운 날", icon: "☀️", note: "더운 날씨엔 부담 없이 산뜻한 메뉴를 추천해요." };
  return { label: "날씨 확인", icon: "🌤️", note: "날씨를 고려해 오늘의 메뉴를 골라볼게요." };
}

function getWeatherFoodRecommendation(weather) {
  if (!weather) return WEATHER_FOODS.balanced;
  if (weather.temperature >= 27) return WEATHER_FOODS.fresh;
  if (
    weather.temperature <= 12 ||
    (weather.code >= 51 && weather.code <= 82) ||
    weather.code >= 95
  ) {
    return WEATHER_FOODS.warm;
  }
  return WEATHER_FOODS.balanced;
}

function renderWeatherFood(weather = currentWeather) {
  const food = getWeatherFoodRecommendation(weather);
  elements.heroFoodImage.src = food.image;
  elements.heroFoodImage.alt = food.alt;
  elements.recommendationFoodImage.src = food.image;
  elements.recommendationFoodImage.alt = food.alt;
  elements.heroFoodCaption.textContent = weather
    ? `오늘의 날씨 · ${food.name}`
    : "지역 검색 후 날씨별 메뉴";
}

async function loadWeather(location, locationLabel) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: "temperature_2m,weather_code",
    timezone: "auto",
  }).toString();

  const response = await fetch(url);
  if (!response.ok) throw new Error("날씨 정보를 가져오지 못했어요.");
  const data = await response.json();
  if (!Number.isFinite(data.current?.temperature_2m) || !Number.isFinite(data.current?.weather_code)) {
    throw new Error("날씨 정보 형식이 올바르지 않아요.");
  }

  currentWeather = {
    temperature: data.current.temperature_2m,
    code: data.current.weather_code,
  };
  const details = weatherDetails(currentWeather.code, currentWeather.temperature);
  const food = getWeatherFoodRecommendation(currentWeather);
  renderWeatherFood(currentWeather);
  elements.temperature.innerHTML = `${Math.round(currentWeather.temperature)}<small>°</small>`;
  elements.weatherCondition.textContent = details.label;
  elements.weatherLocation.textContent = locationLabel;
  elements.weatherLocation.title = locationLabel;
  elements.weatherIcon.textContent = details.icon;
  elements.weatherNote.textContent = `${details.note} 오늘의 날씨 음식은 ${food.name}이에요.`;
  renderReasons();
  renderRecommendations();
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("이 브라우저에서는 위치 기능을 사용할 수 없어요."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      (error) => {
        const messages = {
          1: "위치 권한이 필요해요. 브라우저 설정에서 허용한 뒤 다시 시도해 주세요.",
          2: "현재 위치를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
          3: "위치 확인 시간이 초과됐어요. 다시 시도해 주세요.",
        };
        reject(new Error(messages[error.code] || "위치를 확인하지 못했어요."));
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 },
    );
  });
}

async function geocodeRegion(query) {
  const wait = Math.max(0, 1000 - (Date.now() - lastGeocodeRequestAt));
  if (wait > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, wait));
  }
  lastGeocodeRequestAt = Date.now();

  const results = await fetchLocalJson(
    `/api/geocode/search?query=${encodeURIComponent(query)}`,
    {},
    15000,
  );
  if (!Array.isArray(results)) throw new Error("지역 검색 결과를 읽지 못했어요.");

  return results
    .map((result) => ({
      latitude: Number(result.lat),
      longitude: Number(result.lon),
      label: result.display_name,
    }))
    .filter((result) =>
      Number.isFinite(result.latitude) &&
      Number.isFinite(result.longitude) &&
      typeof result.label === "string"
    );
}

async function reverseGeocodeLocation(location) {
  const wait = Math.max(0, 1000 - (Date.now() - lastGeocodeRequestAt));
  if (wait > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, wait));
  }
  lastGeocodeRequestAt = Date.now();

  const query = new URLSearchParams({
    lat: String(location.latitude),
    lon: String(location.longitude),
  }).toString();
  const result = await fetchLocalJson(`/api/geocode/reverse?${query}`, {}, 15000);
  const address = result.address || {};
  const locationParts = [
    result.name,
    address.city || address.town || address.village || address.county,
    address.city_district || address.borough,
    address.suburb || address.neighbourhood,
  ].filter(Boolean);
  const uniqueParts = [...new Set(locationParts)];
  if (uniqueParts.length === 0) {
    throw new Error("현재 위치의 동네 이름을 찾지 못해 네이버 검색을 할 수 없어요.");
  }
  return uniqueParts.join(" ");
}

async function searchNaverRestaurants(location, locationLabel, regionQuery) {
  let searchTerm = regionQuery.trim();
  if (!searchTerm) {
    searchTerm = locationLabel === "현재 위치 기준"
      ? await reverseGeocodeLocation(location)
      : locationLabel.split(",").slice(0, 3).reverse().join(" ");
  }
  if (!searchTerm) throw new Error("검색 지역을 확인하지 못했어요.");

  const query = `${searchTerm} 음식점`.slice(0, 100);
  const result = await fetchLocalJson(`/api/naver/local?query=${encodeURIComponent(query)}`);
  if (!Array.isArray(result.items)) {
    throw new Error("네이버 검색 결과 형식이 올바르지 않아요.");
  }
  return { ...result, query };
}

function isDaySelected(selector, weekday) {
  const dayParts = selector.match(/Mo-Fr|Mo-Su|Sa-Su|[A-Z][a-z](?:-[A-Z][a-z])?/g);
  if (!dayParts) return true;
  return dayParts.some((part) => {
    if (part.includes("-")) {
      const [start, end] = part.split("-");
      const startDay = DAY_INDEX[start];
      const endDay = DAY_INDEX[end];
      if (startDay === undefined || endDay === undefined) return false;
      return startDay <= endDay
        ? weekday >= startDay && weekday <= endDay
        : weekday >= startDay || weekday <= endDay;
    }
    return DAY_INDEX[part] === weekday;
  });
}

function isOpenAt(openingHours, date = new Date()) {
  if (typeof openingHours !== "string" || !openingHours.trim()) return null;
  const hours = openingHours.trim();
  if (/^24\/7$/i.test(hours)) return true;

  const weekday = date.getDay();
  const minute = date.getHours() * 60 + date.getMinutes();
  let result = null;
  let hasDaySpecificRule = false;
  for (const rule of hours.split(";")) {
    const normalized = rule.trim();
    if (!normalized) continue;
    const dayTokens = normalized.match(/Mo-Fr|Mo-Su|Sa-Su|[A-Z][a-z](?:-[A-Z][a-z])?/g) || [];
    const remaining = normalized
      .replace(/Mo-Fr|Mo-Su|Sa-Su|[A-Z][a-z](?:-[A-Z][a-z])?/g, "")
      .replace(/\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}/g, "")
      .replace(/\b(off|closed|open|24\/7)\b/gi, "")
      .replace(/[\s,]/g, "");
    if (remaining) return null;
    if (dayTokens.length > 0) hasDaySpecificRule = true;
    if (!isDaySelected(normalized, weekday)) continue;
    const explicitlyClosed = /\b(off|closed)\b/i.test(normalized);
    if (explicitlyClosed) {
      result = false;
      continue;
    }
    if (/\b(open|24\/7)\b/i.test(normalized)) {
      result = true;
      continue;
    }

    const ranges = [...normalized.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)];
    if (ranges.length > 0) {
      result = ranges.some((range) => {
        const start = Number(range[1]) * 60 + Number(range[2]);
        const end = Number(range[3]) * 60 + Number(range[4]);
        return end >= start ? minute >= start && minute < end : minute >= start || minute < end;
      });
    } else if (dayTokens.length === 0) {
      return null;
    }
  }
  return result === null && hasDaySpecificRule ? false : result;
}

function haversineDistance(first, second) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const latitudeDelta = toRadians(second.lat - first.latitude);
  const longitudeDelta = toRadians(second.lon - first.longitude);
  const latitude = toRadians(first.latitude);
  const otherLatitude = toRadians(second.lat);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitude) * Math.cos(otherLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function searchNearbyRestaurants(location, radiusKm) {
  const radiusMeters = radiusKm * 1000;
  const query = `[out:json][timeout:12];nwr["amenity"~"^(restaurant|cafe|fast_food|food_court)$"]["name"](around:${radiusMeters},${location.latitude},${location.longitude});out center tags;`;
  const data = await fetchLocalJson(
    "/api/overpass",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ data: query }),
    },
    60000,
  );
  if (!Array.isArray(data.elements)) throw new Error("음식점 검색 결과를 읽지 못했어요.");

  const unique = new Map();
  for (const item of data.elements) {
    const point = item.type === "node" ? item : item.center;
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue;
    const tags = item.tags || {};
    const open = isOpenAt(tags.opening_hours);
    if (open === false) continue;
    const distance = haversineDistance(location, point);
    if (distance > radiusMeters) continue;
    const key = `${item.type}/${item.id}`;
    unique.set(key, {
      id: key,
      name: tags.name || tags["name:ko"] || "이름이 등록되지 않은 음식점",
      amenity: tags.amenity || "restaurant",
      cuisine: tags.cuisine || "",
      openingHours: tags.opening_hours || "",
      open,
      lat: point.lat,
      lon: point.lon,
      tags,
      distance,
    });
  }
  return [...unique.values()];
}

function getRecommendationSignals() {
  const signals = [];
  const sleep = Number(elements.sleep.value);
  if (elements.sleep.value && Number.isFinite(sleep)) {
    signals.push({ label: `수면 ${sleep}시간`, kind: "sleep" });
  }

  const notes = elements.notes.value.trim();
  if (notes) {
    const nutrient = notes.match(/단백질|철분|식이섬유|채소|비타민|칼슘|수분/);
    if (nutrient) signals.push({ label: `${nutrient[0]} 메모 반영`, kind: "health" });
    else signals.push({ label: "컨디션 메모 반영", kind: "health" });
  }

  if (currentWeather) {
    const details = weatherDetails(currentWeather.code, currentWeather.temperature);
    signals.push({ label: `${details.icon} ${details.label}`, kind: "weather" });
  }
  signals.push({ label: MEALS[selectedMeal].label, kind: "meal" });
  return signals;
}

function renderReasons() {
  elements.reasonChips.replaceChildren();
  for (const signal of getRecommendationSignals()) {
    const chip = document.createElement("span");
    chip.className = `reason-chip reason-${signal.kind}`;
    chip.textContent = signal.label;
    elements.reasonChips.append(chip);
  }
}

function getRestaurantCategory(place) {
  const amenity = String(place.amenity || "").toLowerCase();
  const tags = place.tags || {};
  const details = [
    place.name,
    place.cuisine,
    place.category,
    tags.cuisine,
  ].filter(Boolean).join(" ").toLowerCase().replace(/[_-]+/g, " ");

  if (amenity === "cafe" || /coffee|cafe|bakery|dessert|tea|카페|커피|베이커리|디저트/.test(details)) {
    return "cafe";
  }
  if (amenity === "fast_food" || /fast food|street food|snack|burger|hot dog|분식|패스트푸드/.test(details)) {
    return "quick";
  }
  if (/japanese|sushi|ramen|udon|tempura|izakaya|yakitori|sashimi|donburi|일식|초밥|라멘|우동|덮밥/.test(details)) {
    return "japanese";
  }
  if (/chinese|dim sum|sichuan|cantonese|중식|짜장|짬뽕|마라|딤섬/.test(details)) {
    return "chinese";
  }
  if (/korean|bibimbap|bulgogi|kimchi|kimbap|gimbap|tteokbokki|sundubu|galbi|한식|불고기|김치|비빔밥|김밥|떡볶이|순두부|갈비/.test(details)) {
    return "korean";
  }
  if (/italian|french|american|mexican|spanish|greek|mediterranean|steak|pizza|pasta|양식|이탈리안|스테이크|피자|파스타/.test(details)) {
    return "western";
  }
  return "other";
}

function getSelectedRestaurantCategories() {
  return new Set(elements.restaurantCategories
    .filter((input) => input.checked)
    .map((input) => input.value));
}

function hasSelectedRestaurantCategory() {
  return elements.restaurantCategories.some((input) => input.checked);
}

function compareCategoryRank(first, second) {
  const firstReview = restaurantReviews[first.id];
  const secondReview = restaurantReviews[second.id];
  const firstRating = firstReview ? firstReview.rating : 3;
  const secondRating = secondReview ? secondReview.rating : 3;
  if (firstRating !== secondRating) return secondRating - firstRating;
  if (Boolean(firstReview) !== Boolean(secondReview)) return secondReview ? 1 : -1;
  return scoreRestaurant(second) - scoreRestaurant(first) || first.distance - second.distance;
}

function getRestaurantCategoryGroups(selectedCategories) {
  return RESTAURANT_CATEGORIES
    .filter((category) => selectedCategories.has(category.id))
    .map((category) => ({
      ...category,
      places: restaurants
        .filter((place) => getRestaurantCategory(place) === category.id)
        .sort(compareCategoryRank),
    }))
    .filter((category) => category.places.length > 0);
}

function getFilteredLocalSearchPlaces(selectedCategories) {
  const seen = new Set(restaurants.map((place) => place.name.trim().toLocaleLowerCase("ko-KR")));
  return localSearchRestaurants.filter((place) => {
    const key = place.name.trim().toLocaleLowerCase("ko-KR");
    if (!key || seen.has(key) || !selectedCategories.has(getRestaurantCategory(place))) return false;
    seen.add(key);
    return true;
  }).slice(0, 5);
}

function scoreRestaurant(place) {
  const text = `${place.name} ${place.cuisine} ${Object.values(place.tags).join(" ")}`.toLowerCase();
  const notes = elements.notes.value.toLowerCase();
  let score = place.open === true ? 5 : 0;
  const meal = selectedMeal;
  if (meal === "breakfast" && /bakery|cafe|breakfast|brunch|베이커리|빵|카페|샌드위치/.test(text)) score += 3;
  if (meal === "lunch" && /korean|japanese|chinese|lunch|한식|백반|국밥|덮밥|초밥/.test(text)) score += 2;
  if (meal === "dinner" && /korean|barbecue|bbq|dinner|한식|구이|고기|찌개/.test(text)) score += 2;
  if (notes && /단백질/.test(notes) && /chicken|meat|beef|fish|tofu|egg|고기|치킨|생선|두부|계란|구이/.test(text)) score += 4;
  if (notes && /철분/.test(notes) && /beef|meat|spinach|쇠고기|소고기|시금치|고기/.test(text)) score += 4;
  if (notes && /채소|식이섬유/.test(notes) && /vegetarian|salad|vegan|샐러드|채소|비건/.test(text)) score += 4;
  if (notes && /수분/.test(notes) && /soup|noodle|국밥|탕|국수|쌀국수/.test(text)) score += 2;
  if (/트러블|여드름|피부/.test(notes) && /chicken|fish|salad|vegetarian|wholegrain|등푸른|생선|샐러드|채소|통곡물/.test(text)) score += 3;
  if (/졸리|졸림|잠이 몰|수면 부족|잠 부족/.test(notes) && /banana|milk|egg|oat|tofu|바나나|우유|달걀|귀리|두부/.test(text)) score += 3;
  if (/생리|월경|생리통|빈혈/.test(notes) && /beef|spinach|tofu|bean|egg|clam|쇠고기|시금치|두부|콩|계란|조개/.test(text)) score += 4;
  if (/신장|콩팥|투석/.test(notes) && /low.?sodium|저염|light|맑은|신선|두부/.test(text)) score += 2;
  if (currentWeather) {
    const isColdOrWet = currentWeather.temperature <= 12 || currentWeather.code >= 51;
    const isHot = currentWeather.temperature >= 28;
    if (isColdOrWet && /soup|stew|noodle|hotpot|국밥|찌개|탕|국수|전골/.test(text)) score += 3;
    if (isHot && /cold|salad|ice|냉면|샐러드|빙수/.test(text)) score += 3;
  }
  score -= place.distance / 1500;
  return score;
}

function formatDistance(meters) {
  return meters < 1000 ? `${Math.round(meters / 10) * 10}m` : `${(meters / 1000).toFixed(1)}km`;
}

function createMapLink(name, query) {
  const webUrl = `https://map.naver.com/p/search/${encodeURIComponent(query)}`;
  const appUrl = `nmap://search?${new URLSearchParams({
    query,
    appname: window.location.hostname || "localhost",
  })}`;

  const link = document.createElement("a");
  link.className = "map-link";
  link.href = webUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", `${name} 지도에서 보기`);
  link.textContent = "지도 보기 ↗";
  link.addEventListener("click", (event) => {
    if (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return;

    event.preventDefault();
    const fallbackTimer = window.setTimeout(() => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (document.visibilityState === "visible") {
        window.location.assign(webUrl);
      }
    }, 1500);
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        window.clearTimeout(fallbackTimer);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.location.href = appUrl;
  });
  return link;
}

function createRestaurantListItem(place, rank) {
  const item = document.createElement("li");
  item.className = "restaurant-item";

  const rankLabel = document.createElement("span");
  rankLabel.className = "restaurant-rank";
  rankLabel.textContent = `${rank}위`;

  const content = document.createElement("div");
  content.className = "restaurant-content";
  const title = document.createElement("h3");
  title.textContent = place.name;
  const details = document.createElement("p");
  details.className = "restaurant-details";
  const typeLabels = {
    restaurant: "음식점",
    cafe: "카페",
    fast_food: "간편식",
    food_court: "푸드코트",
  };
  details.textContent = `${typeLabels[place.amenity] || "음식점"}${place.cuisine ? ` · ${place.cuisine.replace(/;/g, ", ")}` : ""} · ${formatDistance(place.distance)}`;
  const rating = document.createElement("p");
  rating.className = "restaurant-rating";
  const review = restaurantReviews[place.id];
  rating.textContent = review
    ? `★ ${review.rating}.0 · 이 기기 리뷰 1건`
    : "별점 미등록 · 이 기기 리뷰 0건";
  content.append(title, details, rating);

  if (review && review.comment) {
    const comment = document.createElement("p");
    comment.className = "restaurant-review-comment";
    comment.textContent = review.comment;
    content.append(comment);
  }

  const hours = document.createElement("p");
  hours.className = place.open === true ? "restaurant-hours is-open" : "restaurant-hours is-unknown";
  hours.textContent = place.open === true ? "지금 영업 중 · 등록된 영업시간 기준" : "영업시간 확인 필요";
  content.append(hours);

  if (place.id) {
    const editor = document.createElement("details");
    editor.className = "review-editor";
    const editorSummary = document.createElement("summary");
    editorSummary.textContent = review ? "내 리뷰 수정" : "별점·리뷰 남기기";
    const form = document.createElement("form");
    form.className = "review-form";

    const ratingLabel = document.createElement("label");
    ratingLabel.append(document.createTextNode("별점"));
    const ratingSelect = document.createElement("select");
    ratingSelect.name = "rating";
    ratingSelect.required = true;
    const prompt = document.createElement("option");
    prompt.value = "";
    prompt.textContent = "별점을 선택해 주세요";
    prompt.disabled = true;
    prompt.selected = !review;
    ratingSelect.append(prompt);
    for (let value = 5; value >= 1; value -= 1) {
      const option = document.createElement("option");
      option.value = String(value);
      option.textContent = `${"★".repeat(value)}${"☆".repeat(5 - value)} (${value}점)`;
      option.selected = review?.rating === value;
      ratingSelect.append(option);
    }
    ratingLabel.append(ratingSelect);

    const commentLabel = document.createElement("label");
    commentLabel.append(document.createTextNode("리뷰 (선택)"));
    const commentInput = document.createElement("textarea");
    commentInput.name = "comment";
    commentInput.maxLength = 300;
    commentInput.placeholder = "방문 후기를 간단히 남겨보세요.";
    commentInput.value = review?.comment || "";
    commentLabel.append(commentInput);

    const saveButton = document.createElement("button");
    saveButton.className = "button review-save";
    saveButton.type = "submit";
    saveButton.textContent = review ? "리뷰 수정" : "리뷰 저장";
    form.append(ratingLabel, commentLabel, saveButton);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      saveRestaurantReview(place.id, form);
    });
    editor.append(editorSummary, form);
    content.append(editor);
  }

  const address = [
    place.tags?.["addr:city"],
    place.tags?.["addr:district"],
    place.tags?.["addr:suburb"],
    place.tags?.["addr:street"],
    place.tags?.["addr:housenumber"],
  ].filter(Boolean).join(" ");
  const query = [place.name, address].filter(Boolean).join(" ");
  item.append(rankLabel, content, createMapLink(place.name, query));
  return item;
}

function createLocalSearchListItem(place) {
  const item = document.createElement("li");
  item.className = "restaurant-item";
  const content = document.createElement("div");
  content.className = "restaurant-content";
  const title = document.createElement("h3");
  title.textContent = place.name;
  const details = document.createElement("p");
  details.className = "restaurant-details";
  const category = RESTAURANT_CATEGORIES.find((item) => item.id === getRestaurantCategory(place));
  details.textContent = [
    category ? category.label : "기타",
    "거리·별점 미확인",
    place.roadAddress || place.address,
  ].filter(Boolean).join(" · ");
  content.append(title, details);
  const query = [place.name, place.roadAddress || place.address].filter(Boolean).join(" ");
  item.append(content, createMapLink(place.name, query));
  return item;
}

function renderRecommendations() {
  renderReasons();
  const selectedCategories = getSelectedRestaurantCategories();
  const categoryGroups = getRestaurantCategoryGroups(selectedCategories);
  const additionalPlaces = getFilteredLocalSearchPlaces(selectedCategories);
  const categoryMatchCount = categoryGroups.reduce((count, category) => count + category.places.length, 0);
  const displayedNearbyCount = categoryGroups.reduce((count, category) =>
    count + Math.min(category.places.length, 3), 0
  );
  const displayedLocalCount = additionalPlaces.length;
  const displayedCount = displayedNearbyCount + displayedLocalCount;

  elements.restaurantList.replaceChildren();
  if (displayedCount === 0) {
    if (restaurants.length > 0 || localSearchRestaurants.length > 0) {
      elements.openBadge.lastChild.textContent = " 검색 결과 없음";
      const empty = document.createElement("li");
      empty.className = "category-empty";
      empty.textContent = "선택한 음식 종류에 해당하는 검색 결과가 없어요. 다른 카테고리를 선택해 보세요.";
      elements.restaurantList.append(empty);
    }
    return { total: 0, nearbyCount: 0, localCount: 0, categoryMatchCount };
  }

  for (const category of categoryGroups) {
    const group = document.createElement("li");
    group.className = "restaurant-category-group";
    const heading = document.createElement("h3");
    heading.className = "restaurant-category-title";
    heading.textContent = `${category.label} 추천 순위`;
    const hint = document.createElement("p");
    hint.className = "restaurant-category-hint";
    hint.textContent = "별점 순 · 미평가 식당은 3점 기준, 동점은 식사 추천 점수와 거리로 정렬해요.";
    const ranking = document.createElement("ol");
    ranking.className = "restaurant-ranking";
    for (const [index, place] of category.places.slice(0, 3).entries()) {
      ranking.append(createRestaurantListItem(place, index + 1));
    }
    group.append(heading, hint, ranking);
    elements.restaurantList.append(group);
  }

  if (displayedLocalCount > 0) {
    const group = document.createElement("li");
    group.className = "restaurant-category-group";
    const heading = document.createElement("h3");
    heading.className = "restaurant-category-title";
    heading.textContent = "지역 검색 참고";
    const hint = document.createElement("p");
    hint.className = "restaurant-category-hint";
    hint.textContent = "이 결과는 거리와 별점 정보가 확인되지 않아 카테고리 순위에 포함하지 않았어요.";
    const ranking = document.createElement("ol");
    ranking.className = "restaurant-ranking";
    for (const place of additionalPlaces) ranking.append(createLocalSearchListItem(place));
    group.append(heading, hint, ranking);
    elements.restaurantList.append(group);
  }

  const confirmedOpen = categoryGroups.reduce((count, category) =>
    count + category.places.filter((place) => place.open === true).length, 0
  );
  const openCount = confirmedOpen > 0 ? `${confirmedOpen}곳 영업 중` : "영업시간 확인 필요";
  elements.openBadge.lastChild.textContent = ` ${openCount}`;
  elements.recommendationIntro.querySelector(".recommendation-title").textContent =
    `${MEALS[selectedMeal].label}, 카테고리별로 골라봤어요.`;
  elements.recommendationIntro.querySelector(".recommendation-description").textContent =
    "이 기기에 직접 남긴 별점과 오늘의 식사 추천 점수로 순위를 정했어요.";
  return {
    total: displayedCount,
    nearbyCount: displayedNearbyCount,
    localCount: displayedLocalCount,
    categoryMatchCount,
  };
}

function setSearchButtonsBusy(isBusy) {
  elements.findButton.disabled = isBusy;
  elements.searchRadius.disabled = isBusy;
  for (const input of elements.restaurantCategories) input.disabled = isBusy;
  elements.regionSearchButton.disabled = isBusy;
  elements.regionQuery.disabled = isBusy;
  elements.regionResults.disabled = isBusy;
  for (const button of elements.quickRegions) button.disabled = isBusy;
  elements.findButton.innerHTML = isBusy
    ? "검색 중…"
    : '<span aria-hidden="true">⌖</span> 내 주변 음식점 찾기';
  elements.regionSearchButton.textContent = isBusy ? "검색 중…" : "지역 검색";
}

function makeMapPopup(text) {
  const popup = document.createElement("span");
  popup.textContent = text;
  return popup;
}

function clearRestaurantMarkers() {
  for (const marker of restaurantMarkers) marker.remove();
  restaurantMarkers = [];
}

function renderRestaurantMarkers(places) {
  if (!locationMap || !window.L) return;
  clearRestaurantMarkers();
  const selectedCategories = getSelectedRestaurantCategories();
  const visiblePlaces = places.filter((place) =>
    selectedCategories.has(getRestaurantCategory(place))
  );
  for (const place of visiblePlaces.slice(0, 8)) {
    const marker = window.L.marker([place.lat, place.lon]).addTo(locationMap);
    marker.bindPopup(makeMapPopup(place.name));
    restaurantMarkers.push(marker);
  }
}

function showLocationOnMap(location, locationLabel, radiusMeters) {
  const { latitude, longitude } = location;
  if (!window.L) {
    elements.locationMap.hidden = true;
    elements.mapPlaceholder.hidden = false;
    elements.mapPlaceholder.textContent = "지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.";
    return;
  }

  try {
    const position = [latitude, longitude];
    elements.locationMap.hidden = false;
    if (!locationMap) {
      locationMap = window.L.map(elements.locationMap).setView(position, 15);
      window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).addTo(locationMap);
    }
    if (searchRadiusCircle) searchRadiusCircle.remove();
    searchRadiusCircle = window.L.circle(position, {
      color: "#517b55",
      fillColor: "#8fb78a",
      fillOpacity: 0.12,
      radius: radiusMeters,
      weight: 2,
    }).addTo(locationMap);
    locationMap.fitBounds(searchRadiusCircle.getBounds(), {
      padding: [24, 24],
      maxZoom: 15,
    });
    if (!locationMarker) locationMarker = window.L.marker(position).addTo(locationMap);
    else locationMarker.setLatLng(position);
    locationMarker.bindPopup(makeMapPopup(locationLabel)).openPopup();
    elements.mapPlaceholder.hidden = true;
    window.setTimeout(() => locationMap.invalidateSize(), 0);
  } catch (error) {
    elements.locationMap.hidden = true;
    elements.mapPlaceholder.hidden = false;
    elements.mapPlaceholder.textContent = error.message;
  }
}

function resetLocationMap() {
  elements.locationMap.hidden = true;
  elements.mapPlaceholder.hidden = false;
  elements.mapPlaceholder.textContent = "현재 위치를 가져오거나 지역을 검색하면 지도에 표시돼요.";
  clearRestaurantMarkers();
  if (searchRadiusCircle) {
    searchRadiusCircle.remove();
    searchRadiusCircle = null;
  }
  if (locationMarker) {
    locationMarker.remove();
    locationMarker = null;
  }
}

function prepareForLocationSearch(locationLabel) {
  resetLocationMap();
  restaurants = [];
  localSearchRestaurants = [];
  currentWeather = null;
  renderWeatherFood(null);
  elements.restaurantList.replaceChildren();
  elements.openBadge.lastChild.textContent = " 검색 중";
  elements.recommendationIntro.querySelector(".recommendation-title").textContent = "주변을 살펴보고 있어요";
  elements.recommendationIntro.querySelector(".recommendation-description").textContent =
    `${locationLabel} 주변 음식점과 현재 날씨를 확인하고 있어요.`;
  elements.temperature.innerHTML = "--<small>°</small>";
  elements.weatherCondition.textContent = "날씨를 확인하고 있어요";
  elements.weatherLocation.textContent = locationLabel;
  elements.weatherLocation.title = locationLabel;
  elements.weatherIcon.textContent = "⛅";
  elements.weatherNote.textContent = "날씨도 메뉴 추천에 반영할게요.";
  renderReasons();
  setStatus("위치와 주변 음식점, 날씨를 확인하고 있어요.");
}

function saveRestaurantRankingSnapshot(locationLabel, radiusLabel, places) {
  const categories = new Map(RESTAURANT_CATEGORIES.map((category) => [category.id, category.label]));
  const snapshot = {
    locationLabel,
    radiusLabel,
    searchedAt: new Date().toISOString(),
    items: places.map((place) => {
      const categoryId = getRestaurantCategory(place);
      return {
        id: place.id,
        name: place.name,
        category: categories.get(categoryId) || "기타",
        distance: place.distance,
        open: place.open,
        score: scoreRestaurant(place),
      };
    }),
  };
  sessionStorage.setItem(RESTAURANT_RANKING_KEY, JSON.stringify(snapshot));
}

async function searchAtLocation(location, locationLabel, regionQuery = "") {
  const radiusKm = Number(elements.searchRadius.value);
  const radiusMeters = radiusKm * 1000;
  const radiusLabel = radiusMeters < 1000 ? `${radiusMeters}m` : `${radiusKm}km`;
  prepareForLocationSearch(locationLabel);
  showLocationOnMap(location, locationLabel, radiusMeters);
  const results = await Promise.allSettled([
    searchNearbyRestaurants(location, radiusKm),
    loadWeather(location, locationLabel),
    searchNaverRestaurants(location, locationLabel, regionQuery),
  ]);

  restaurants = results[0].status === "fulfilled" ? results[0].value : [];
  localSearchRestaurants = results[2].status === "fulfilled" && results[2].value.configured
    ? results[2].value.items
    : [];
  let rankingSnapshotError = null;
  if (results[0].status === "fulfilled") {
    try {
      saveRestaurantRankingSnapshot(locationLabel, radiusLabel, restaurants);
    } catch (error) {
      rankingSnapshotError = error;
    }
  }
  renderRestaurantMarkers(restaurants);
  const searchSummary = renderRecommendations();

  if (searchSummary.total === 0) {
    elements.openBadge.lastChild.textContent = " 검색 실패";
    if (results[0].status === "rejected") {
      const message = results[0].reason.message || "주변 음식점을 검색하지 못했어요.";
      elements.recommendationIntro.querySelector(".recommendation-title").textContent = "음식점 검색에 실패했어요";
      elements.recommendationIntro.querySelector(".recommendation-description").textContent = "인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.";
      setStatus(message, true);
    } else if (restaurants.length > 0 && searchSummary.categoryMatchCount === 0) {
      elements.openBadge.lastChild.textContent = "카테고리 결과 없음";
      elements.recommendationIntro.querySelector(".recommendation-title").textContent = "선택한 음식 종류를 찾지 못했어요";
      elements.recommendationIntro.querySelector(".recommendation-description").textContent = "다른 음식 카테고리를 선택해 다시 확인해 주세요.";
      setStatus("검색 반경 안에 선택한 카테고리의 음식점이 없어요.", true);
    } else {
      elements.openBadge.lastChild.textContent = " 검색 결과 없음";
      elements.recommendationIntro.querySelector(".recommendation-title").textContent = "주변 음식점을 찾지 못했어요";
      elements.recommendationIntro.querySelector(".recommendation-description").textContent = "다른 지역을 검색하거나 잠시 후 다시 시도해 주세요.";
      setStatus(`${radiusLabel} 안에서 음식점 정보를 찾지 못했어요.`, true);
    }
  } else if (searchSummary.nearbyCount === 0) {
    elements.openBadge.lastChild.textContent = "주변 음식점";
    elements.recommendationIntro.querySelector(".recommendation-title").textContent = "이 지역의 식당을 찾아봤어요";
    elements.recommendationIntro.querySelector(".recommendation-description").textContent = "아래 지역 검색 결과는 거리와 별점 정보가 확인되지 않아요.";
    setStatus(`반경 ${radiusLabel} 내 카테고리 음식점은 없어요. 거리 미확인 지역 검색 결과 ${searchSummary.localCount}곳을 참고해 주세요.`);
  } else {
    const localResultsNote = searchSummary.localCount > 0
      ? ` 거리·별점 미확인 지역 검색 결과 ${searchSummary.localCount}곳도 표시했어요.`
      : "";
    setStatus(`${radiusLabel} 반경 내 카테고리 음식점 ${searchSummary.nearbyCount}곳을 표시했어요.${localResultsNote} 영업시간은 방문 전에 한 번 더 확인해 주세요.`);
  }

  if (results[1].status === "rejected") {
    elements.weatherCondition.textContent = "날씨를 불러오지 못했어요";
    elements.weatherLocation.textContent = locationLabel;
    setStatus("주변 음식점은 검색했지만 날씨를 불러오지 못했어요.", true);
  } else if (results[2].status === "rejected" && restaurants.length > 0) {
    setStatus("일부 음식점 정보는 불러오지 못했어요. 표시된 주변 장소를 참고해 주세요.", true);
  }

  if (rankingSnapshotError) {
    setStatus(`음식점은 검색했지만 Top 10 결과를 저장하지 못했어요: ${rankingSnapshotError.message}`, true);
  }

}

async function findNearby() {
  if (!hasSelectedRestaurantCategory()) {
    setStatus("검색할 음식 카테고리를 하나 이상 선택해 주세요.", true);
    return;
  }
  setSearchButtonsBusy(true);
  prepareForLocationSearch("현재 위치 기준");
  setStatus("현재 위치를 확인하고 있어요.");
  try {
    const location = await getCurrentPosition();
    await searchAtLocation(location, "현재 위치 기준");
  } catch (error) {
    elements.openBadge.lastChild.textContent = "검색 실패";
    elements.recommendationIntro.querySelector(".recommendation-title").textContent = "위치를 확인하지 못했어요";
    elements.recommendationIntro.querySelector(".recommendation-description").textContent = "위치 권한을 확인하거나 지역을 직접 입력해 주세요.";
    setStatus(error.message || "위치를 확인하지 못했어요.", true);
  } finally {
    setSearchButtonsBusy(false);
  }
}

function showGeocodedLocations(locations) {
  geocodedLocations = locations;
  elements.regionResults.replaceChildren();
  for (const [index, location] of locations.entries()) {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = location.label;
    elements.regionResults.append(option);
  }
  elements.regionResults.hidden = locations.length < 2;
}

async function findRegion() {
  const query = elements.regionQuery.value.trim();
  if (!hasSelectedRestaurantCategory()) {
    setStatus("검색할 음식 카테고리를 하나 이상 선택해 주세요.", true);
    return;
  }
  if (query.length < 2) {
    setStatus("검색할 지역을 두 글자 이상 입력해 주세요.", true);
    elements.regionQuery.focus();
    return;
  }

  setSearchButtonsBusy(true);
  geocodedLocations = [];
  elements.regionResults.replaceChildren();
  elements.regionResults.hidden = true;
  prepareForLocationSearch(query);
  setStatus(`'${query}' 지역을 찾고 있어요.`);
  try {
    const locations = await geocodeRegion(query);
    if (locations.length === 0) {
      geocodedLocations = [];
      elements.regionResults.replaceChildren();
      elements.regionResults.hidden = true;
      elements.openBadge.lastChild.textContent = "지역 검색 결과 없음";
      elements.recommendationIntro.querySelector(".recommendation-title").textContent = "지역을 찾지 못했어요";
      elements.recommendationIntro.querySelector(".recommendation-description").textContent = "시·구·동 이름을 확인하고 다시 검색해 주세요.";
      setStatus("해당 지역을 찾지 못했어요. 시·구·동 이름을 확인해 주세요.", true);
      return;
    }

    showGeocodedLocations(locations);
    await searchAtLocation(locations[0], locations[0].label, query);
  } catch (error) {
    elements.openBadge.lastChild.textContent = "지역 검색 실패";
    elements.recommendationIntro.querySelector(".recommendation-title").textContent = "지역을 검색하지 못했어요";
    elements.recommendationIntro.querySelector(".recommendation-description").textContent = "인터넷 연결을 확인하고 다시 시도해 주세요.";
    setStatus(error.message || "지역을 검색하지 못했어요.", true);
  } finally {
    setSearchButtonsBusy(false);
  }
}

async function searchSelectedRegion() {
  const selected = geocodedLocations[Number(elements.regionResults.value)];
  if (!selected) return;
  if (!hasSelectedRestaurantCategory()) {
    setStatus("검색할 음식 카테고리를 하나 이상 선택해 주세요.", true);
    return;
  }

  setSearchButtonsBusy(true);
  try {
    await searchAtLocation(selected, selected.label, elements.regionQuery.value.trim());
  } finally {
    setSearchButtonsBusy(false);
  }
}

function initializeDate() {
  elements.date.textContent = new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
}

for (const tab of elements.mealTabs) {
  tab.addEventListener("click", () => {
    selectedMeal = tab.dataset.meal;
    updateMealTabs();
    saveDailyCheckIn();
    renderRecommendations();
  });
}

elements.sleep.addEventListener("input", renderHealthGuidance);
elements.sleep.addEventListener("change", saveDailyCheckIn);
elements.notes.addEventListener("input", () => {
  renderHealthGuidance();
  updateActiveHealthPreset();
});
elements.notes.addEventListener("change", saveDailyCheckIn);
for (const button of elements.healthPresets) {
  button.addEventListener("click", () => {
    elements.notes.value = button.dataset.health;
    renderHealthGuidance();
    updateActiveHealthPreset();
    saveDailyCheckIn();
  });
}
for (const input of elements.restaurantCategories) {
  input.addEventListener("change", () => {
    renderRestaurantMarkers(restaurants);
    const summary = renderRecommendations();
    if (restaurants.length > 0 || localSearchRestaurants.length > 0) {
      setStatus(summary.total > 0
        ? "선택한 음식 카테고리의 순위를 업데이트했어요."
        : "선택한 음식 종류에 해당하는 검색 결과가 없어요. 카테고리를 확인해 주세요.", summary.total === 0);
    }
  });
}
elements.findButton.addEventListener("click", findNearby);
elements.regionSearchButton.addEventListener("click", findRegion);
elements.regionQuery.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    findRegion();
  }
});
elements.regionQuery.addEventListener("input", () => {
  geocodedLocations = [];
  elements.regionResults.replaceChildren();
  elements.regionResults.hidden = true;
});
elements.regionResults.addEventListener("change", searchSelectedRegion);
for (const button of elements.quickRegions) {
  button.addEventListener("click", () => {
    elements.regionQuery.value = button.dataset.regionQuery;
    findRegion();
  });
}

initializeDate();
initializeCheckIn();
restaurantReviews = readRestaurantReviews();
renderWeatherFood();
renderHealthGuidance();
updateActiveHealthPreset();
renderReasons();
