"use strict";

const RESTAURANT_RANKING_KEY = "one-meal:last-nearby-search:v1";
const RESTAURANT_REVIEWS_KEY = "one-meal:restaurant-reviews:v1";

const elements = {
  context: document.getElementById("ranking-context"),
  empty: document.getElementById("ranking-empty"),
  emptyCopy: document.getElementById("ranking-empty-copy"),
  emptyTitle: document.getElementById("ranking-empty-title"),
  list: document.getElementById("ranking-list"),
  refresh: document.getElementById("ranking-refresh"),
  status: document.getElementById("ranking-status"),
  reviewContext: document.getElementById("review-ranking-context"),
  reviewEmpty: document.getElementById("review-ranking-empty"),
  reviewEmptyCopy: document.getElementById("review-ranking-empty-copy"),
  reviewEmptyTitle: document.getElementById("review-ranking-empty-title"),
  reviewList: document.getElementById("review-ranking-list"),
  reviewStatus: document.getElementById("review-ranking-status"),
};

function readSnapshot() {
  const raw = sessionStorage.getItem(RESTAURANT_RANKING_KEY);
  if (!raw) return null;

  const snapshot = JSON.parse(raw);
  if (
    !snapshot ||
    typeof snapshot.locationLabel !== "string" ||
    typeof snapshot.radiusLabel !== "string" ||
    typeof snapshot.searchedAt !== "string" ||
    !Array.isArray(snapshot.items)
  ) {
    throw new Error("저장된 랭킹 검색 결과 형식이 올바르지 않아요.");
  }

  for (const item of snapshot.items) {
    if (
      !item ||
      typeof item.id !== "string" ||
      typeof item.name !== "string" ||
      typeof item.category !== "string" ||
      !Number.isFinite(item.distance) ||
      !Number.isFinite(item.score) ||
      (item.open !== null && typeof item.open !== "boolean")
    ) {
      throw new Error("저장된 음식점 정보가 올바르지 않아요. 홈에서 다시 검색해 주세요.");
    }
  }
  return snapshot;
}

function readReviews() {
  const raw = localStorage.getItem(RESTAURANT_REVIEWS_KEY);
  if (!raw) return {};
  const reviews = JSON.parse(raw);
  if (!reviews || typeof reviews !== "object" || Array.isArray(reviews)) {
    throw new Error("저장된 별점 정보를 읽을 수 없어요.");
  }

  for (const review of Object.values(reviews)) {
    if (
      !review ||
      !Number.isInteger(review.rating) ||
      review.rating < 1 ||
      review.rating > 5 ||
      typeof review.comment !== "string"
    ) {
      throw new Error("저장된 별점 정보가 올바르지 않아요.");
    }
  }
  return reviews;
}

function compareRank(first, second, reviews) {
  const firstReview = reviews[first.id];
  const secondReview = reviews[second.id];
  const firstRating = firstReview ? firstReview.rating : 3;
  const secondRating = secondReview ? secondReview.rating : 3;
  if (firstRating !== secondRating) return secondRating - firstRating;
  if (Boolean(firstReview) !== Boolean(secondReview)) return secondReview ? 1 : -1;
  return second.score - first.score ||
    first.distance - second.distance ||
    first.name.localeCompare(second.name, "ko");
}

function compareReviewRank(first, second, reviews) {
  const firstReview = reviews[first.id];
  const secondReview = reviews[second.id];
  return secondReview.rating - firstReview.rating ||
    second.score - first.score ||
    first.distance - second.distance ||
    first.name.localeCompare(second.name, "ko");
}

function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters)}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

function createRankingItem(place, rank, reviews, reviewRank = false) {
  const item = document.createElement("li");
  item.className = "top10-item";

  const rankNumber = document.createElement("span");
  rankNumber.className = "top10-number";
  rankNumber.textContent = String(rank).padStart(2, "0");
  rankNumber.setAttribute("aria-label", `${rank}위`);

  const details = document.createElement("div");
  details.className = "top10-details";

  const title = document.createElement("h3");
  title.textContent = place.name;
  const category = document.createElement("p");
  category.className = "top10-category";
  category.textContent = place.category;

  const meta = document.createElement("div");
  meta.className = "top10-meta";
  const distance = document.createElement("span");
  distance.textContent = formatDistance(place.distance);
  const opening = document.createElement("span");
  opening.textContent = place.open === true ? "영업 중" : "영업시간 확인 필요";
  const review = document.createElement("span");
  review.textContent = reviewRank
    ? `내 별점 ${reviews[place.id].rating} / 5`
    : reviews[place.id]
      ? `내 별점 ${reviews[place.id].rating} / 5`
      : "내 별점 없음";
  meta.append(distance, opening, review);
  details.append(title, category, meta);

  if (reviewRank && reviews[place.id].comment) {
    const comment = document.createElement("p");
    comment.className = "top10-review-comment";
    comment.textContent = reviews[place.id].comment;
    details.append(comment);
  }

  item.append(rankNumber, details);
  return item;
}

function showReviewEmpty(title, copy) {
  elements.reviewList.hidden = true;
  elements.reviewList.replaceChildren();
  elements.reviewEmpty.hidden = false;
  elements.reviewEmptyTitle.textContent = title;
  elements.reviewEmptyCopy.textContent = copy;
}

function renderReviewRanking(snapshot, reviews) {
  elements.reviewStatus.textContent = "";
  elements.reviewEmpty.hidden = true;
  elements.reviewList.replaceChildren();

  if (!snapshot) {
    elements.reviewContext.textContent = "주변 음식점을 검색하면 리뷰순으로 볼 수 있어요.";
    showReviewEmpty(
      "아직 검색 결과가 없어요",
      "오늘의 추천 페이지에서 주변 음식점을 검색한 뒤 별점이나 리뷰를 작성해 주세요.",
    );
    return;
  }

  const reviewedPlaces = snapshot.items
    .filter((place) => reviews[place.id])
    .sort((first, second) => compareReviewRank(first, second, reviews))
    .slice(0, 10);
  const reviewedCount = snapshot.items.filter((place) => reviews[place.id]).length;
  elements.reviewContext.textContent =
    `${snapshot.locationLabel} · 별점 리뷰 ${reviewedCount}곳`;

  if (reviewedPlaces.length === 0) {
    showReviewEmpty(
      "이 지역 검색 결과에 작성한 리뷰가 없어요",
      "홈에서 음식점을 검색하고 각 식당 카드에서 별점과 리뷰를 남겨보세요.",
    );
    return;
  }

  reviewedPlaces.forEach((place, index) => {
    elements.reviewList.append(createRankingItem(place, index + 1, reviews, true));
  });
  elements.reviewList.hidden = false;
  elements.reviewStatus.textContent =
    `${reviewedCount}곳의 직접 작성한 별점 중 상위 ${reviewedPlaces.length}곳을 표시해요.`;
}

function showEmpty(title, copy) {
  elements.list.hidden = true;
  elements.list.replaceChildren();
  elements.empty.hidden = false;
  elements.emptyTitle.textContent = title;
  elements.emptyCopy.textContent = copy;
}

function renderRanking() {
  elements.status.textContent = "";
  elements.empty.hidden = true;
  elements.list.replaceChildren();
  try {
    const snapshot = readSnapshot();
    const reviews = readReviews();
    renderReviewRanking(snapshot, reviews);
    if (!snapshot) {
      elements.context.textContent = "마지막 검색 결과가 없어요.";
      showEmpty(
        "아직 검색 결과가 없어요",
        "오늘의 추천 페이지에서 지역을 검색하면 주변 음식점 랭킹을 볼 수 있어요.",
      );
      return;
    }

    const sortedPlaces = [...snapshot.items].sort((first, second) =>
      compareRank(first, second, reviews));
    const topPlaces = sortedPlaces.slice(0, 10);
    const searchedAt = new Date(snapshot.searchedAt);
    const timeLabel = Number.isNaN(searchedAt.getTime())
      ? ""
      : ` · 검색 ${searchedAt.toLocaleString("ko-KR")}`;
    elements.context.textContent =
      `${snapshot.locationLabel} · 반경 ${snapshot.radiusLabel} · ${snapshot.items.length}곳${timeLabel}`;

    if (topPlaces.length === 0) {
      showEmpty(
        "검색된 음식점이 없어요",
        "다른 지역이나 검색 반경을 선택해 주변 음식점을 다시 찾아보세요.",
      );
      return;
    }

    topPlaces.forEach((place, index) => {
      elements.list.append(createRankingItem(place, index + 1, reviews));
    });
    elements.list.hidden = false;
    elements.status.textContent =
      `${snapshot.items.length}곳 중 ${topPlaces.length}곳을 표시해요. 별점이 없는 음식점은 추천 점수와 거리를 반영합니다.`;
  } catch (error) {
    elements.context.textContent = "랭킹 정보를 불러오지 못했어요.";
    showEmpty("랭킹 정보를 읽지 못했어요", "홈에서 다시 검색하거나 저장된 별점 정보를 확인해 주세요.");
    elements.status.textContent = error.message || "랭킹 정보를 읽는 중 오류가 발생했어요.";
    elements.reviewContext.textContent = "리뷰 랭킹을 불러오지 못했어요.";
    showReviewEmpty("리뷰 랭킹을 읽지 못했어요", "저장된 별점 정보를 확인한 뒤 새로고침해 주세요.");
    elements.reviewStatus.textContent = error.message || "리뷰 랭킹을 읽는 중 오류가 발생했어요.";
  }
}

elements.refresh.addEventListener("click", renderRanking);
renderRanking();
