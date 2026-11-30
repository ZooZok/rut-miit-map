(function () {
  "use strict";

  const DATA = window.CAMPUS_DATA;
  if (!DATA) {
    return;
  }

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 4;
  const ZOOM_STEP = 1.25;

  const state = {
    buildingId: DATA.defaultBuildingId,
    floor: DATA.defaultFloor,
    selectedId: null,
    activeTypes: new Set(["room", "stairs", "wc", "elevator"]),
    baseWidth: 1158,
    baseHeight: 834,
    scale: 1,
    tx: 0,
    ty: 0,
    isDragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragStartY: 0,
    dragStartTx: 0,
    dragStartTy: 0,
    highlightedSuggestionIndex: -1,
    currentMatches: []
  };

  // Элементы DOM
  const els = {
    buildingSelect: document.getElementById("building-select"),
    floorSelect: document.getElementById("floor-select"),
    headerLocationLabel: document.getElementById("header-location-label"),

    searchForm: document.getElementById("search-form"),
    searchInput: document.getElementById("search-input"),
    searchClearBtn: document.getElementById("search-clear-btn"),
    searchSuggestions: document.getElementById("search-suggestions"),

    mapViewport: document.getElementById("map-viewport"),
    mapTransformLayer: document.getElementById("map-transform-layer"),
    mapStage: document.getElementById("map-stage"),
    mapImage: document.getElementById("map-image"),
    mapOverlay: document.getElementById("map-overlay"),
    mapPin: document.getElementById("map-pin"),

    legendToggleBtn: document.getElementById("legend-toggle-btn"),
    legendBody: document.getElementById("legend-body"),
    legendItems: Array.from(document.querySelectorAll("[data-filter-type]")),

    zoomInBtn: document.getElementById("zoom-in-btn"),
    zoomOutBtn: document.getElementById("zoom-out-btn"),
    resetViewBtn: document.getElementById("reset-view-btn"),
    zoomPercentBadge: document.getElementById("zoom-percent-badge"),

    infoCard: document.getElementById("info-card"),
    infoTypeBadge: document.getElementById("info-type-badge"),
    infoCloseBtn: document.getElementById("info-close-btn"),
    infoTitle: document.getElementById("info-title"),
    infoWing: document.getElementById("info-wing"),
    infoDescription: document.getElementById("info-description"),

    emptyState: document.getElementById("empty-state"),
    emptyStateSubtitle: document.getElementById("empty-state-subtitle"),
    goDefaultBtn: document.getElementById("go-default-btn")
  };

  const zoneElements = new Map();

  function getActivePlan() {
    const key = state.buildingId + "-" + state.floor;
    return DATA.plans[key] || null;
  }

  function getDefaultPlan() {
    return DATA.plans[DATA.defaultBuildingId + "-" + DATA.defaultFloor];
  }

  function getBuildingById(id) {
    return DATA.buildings.find(function (b) {
      return b.id === id;
    }) || DATA.buildings[0];
  }

  function populateBuildingSelect() {
    els.buildingSelect.textContent = "";
    DATA.buildings.forEach(function (building) {
      const opt = document.createElement("option");
      opt.value = building.id;
      opt.textContent = building.name;
      if (building.id === state.buildingId) {
        opt.selected = true;
      }
      els.buildingSelect.appendChild(opt);
    });
  }

  function populateFloorSelect() {
    const building = getBuildingById(state.buildingId);
    const floors = building ? building.floors : [1, 2, 3, 4, 5];
    if (!floors.includes(state.floor)) {
      state.floor = floors[floors.length - 1];
    }

    els.floorSelect.textContent = "";
    floors.forEach(function (fl) {
      const opt = document.createElement("option");
      opt.value = String(fl);
      opt.textContent = fl + " этаж";
      if (fl === state.floor) {
        opt.selected = true;
      }
      els.floorSelect.appendChild(opt);
    });
  }

  function updateHeaderLocationLabel() {
    const building = getBuildingById(state.buildingId);
    const buildingName = building ? building.name : "";
    els.headerLocationLabel.textContent = buildingName + " · " + state.floor + " этаж";
  }

  function renderMapZones() {
    const plan = getActivePlan();
    els.mapOverlay.textContent = "";
    zoneElements.clear();

    if (!plan) {
      return;
    }

    plan.items.forEach(function (item) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "map-zone map-zone--" + item.type;
      btn.dataset.itemId = item.id;
      btn.dataset.itemType = item.type;
      btn.style.left = item.x + "%";
      btn.style.top = item.y + "%";
      btn.style.width = item.w + "%";
      btn.style.height = item.h + "%";
      btn.setAttribute("aria-label", item.title + " (" + item.wing + ")");
      btn.title = item.title;

      btn.addEventListener("click", function (event) {
        if (state.dragMoved) {
          event.preventDefault();
          return;
        }
        selectItem(item.id, { focus: false });
      });

      els.mapOverlay.appendChild(btn);
      zoneElements.set(item.id, btn);
    });

    applyZoneFilterStyles();
    syncSelectedVisuals();
  }

  function applyZoneFilterStyles() {
    const showFilterHints = state.activeTypes.size < 4;
    zoneElements.forEach(function (btn) {
      const type = btn.dataset.itemType;
      const isVisible = state.activeTypes.has(type);
      btn.classList.toggle("is-filtered-out", !isVisible);
      btn.classList.toggle("is-highlighted", showFilterHints && isVisible);
    });
  }

  function syncSelectedVisuals() {
    const plan = getActivePlan();
    let selectedItem = null;

    zoneElements.forEach(function (btn, id) {
      const isSelected = id === state.selectedId;
      btn.classList.toggle("is-selected", isSelected);
      if (isSelected && plan) {
        selectedItem = plan.items.find(function (entry) {
          return entry.id === id;
        }) || null;
      }
    });

    if (!selectedItem) {
      els.mapPin.hidden = true;
      els.infoCard.hidden = true;
      return;
    }

    // Если тип был выключен в легенде — включаем его обратно при явном выборе
    if (!state.activeTypes.has(selectedItem.type)) {
      state.activeTypes.add(selectedItem.type);
      syncLegendButtons();
      applyZoneFilterStyles();
    }

    // Позиционируем пин по центру зоны
    const cx = selectedItem.x + selectedItem.w / 2;
    const cy = selectedItem.y + selectedItem.h / 2;
    els.mapPin.style.left = cx + "%";
    els.mapPin.style.top = cy + "%";
    els.mapPin.hidden = false;

    // Обновляем карточку (только textContent — защита от XSS)
    const typeLabel = DATA.typeLabels[selectedItem.type] || "Объект";
    els.infoTypeBadge.className = "info-type-badge info-type-badge--" + selectedItem.type;
    els.infoTypeBadge.textContent = typeLabel;
    els.infoTitle.textContent = selectedItem.title;
    els.infoWing.textContent = selectedItem.wing;
    els.infoDescription.textContent = selectedItem.description;
    els.infoCard.hidden = false;
  }

  function selectItem(itemId, options) {
    const opts = options || {};
    let targetPlanKey = opts.planKey || null;
    let targetPlan = targetPlanKey ? DATA.plans[targetPlanKey] : getActivePlan();

    if (!targetPlan || !targetPlan.items.some(function (it) { return it.id === itemId; })) {
      targetPlan = null;
      const planKeys = Object.keys(DATA.plans);
      for (let i = 0; i < planKeys.length; i += 1) {
        const key = planKeys[i];
        const candidate = DATA.plans[key];
        if (candidate && candidate.items.some(function (it) { return it.id === itemId; })) {
          targetPlan = candidate;
          targetPlanKey = key;
          break;
        }
      }
    }

    if (!targetPlan) {
      return;
    }

    const switchedLocation =
      state.buildingId !== targetPlan.buildingId || state.floor !== targetPlan.floor;

    if (switchedLocation) {
      state.buildingId = targetPlan.buildingId;
      state.floor = targetPlan.floor;
      els.buildingSelect.value = state.buildingId;
      populateFloorSelect();
      updateHeaderLocationLabel();
      updateViewAvailability();
    }

    state.selectedId = itemId;
    syncSelectedVisuals();

    if (opts.focus) {
      const plan = getActivePlan();
      const item = plan && plan.items.find(function (entry) {
        return entry.id === itemId;
      });
      if (item) {
        if (switchedLocation) {
          requestAnimationFrame(function () {
            recomputeBaseSize();
            focusOnItem(item);
          });
        } else {
          focusOnItem(item);
        }
      }
    }
  }

  function clearSelection() {
    state.selectedId = null;
    syncSelectedVisuals();
  }

  function updateViewAvailability() {
    const plan = getActivePlan();
    updateHeaderLocationLabel();

    if (plan) {
      els.emptyState.hidden = true;
      els.mapViewport.hidden = false;
      if (els.mapImage && plan.imageSrc) {
        if (els.mapImage.getAttribute("src") !== plan.imageSrc) {
          els.mapImage.src = plan.imageSrc;
        }
        const building = getBuildingById(plan.buildingId);
        els.mapImage.alt = "План " + (building ? building.name : "") + ", " + plan.floor + " этаж РУТ (МИИТ)";
      }
      renderMapZones();
      requestAnimationFrame(function () {
        recomputeBaseSize();
        resetTransform({ instant: true });
      });
    } else {
      clearSelection();
      els.mapViewport.hidden = true;
      els.emptyState.hidden = false;
      const building = getBuildingById(state.buildingId);
      const buildingName = building ? building.name : "";
      els.emptyStateSubtitle.textContent =
        "Выбрано: " + buildingName + ", " + state.floor + " этаж. Сейчас доступны интерактивные схемы 3 корпуса: 3 и 5 этажи.";
    }
  }

  // ------------------------------------------------------------------------
  // Математика масштабирования и панорамирования
  // ------------------------------------------------------------------------
  function recomputeBaseSize() {
    const plan = getActivePlan() || getDefaultPlan();
    if (!plan) {
      return;
    }

    const rect = els.mapViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const imgRatio = plan.imageWidth / plan.imageHeight;
    const viewRatio = rect.width / rect.height;

    let baseW;
    let baseH;

    if (viewRatio > imgRatio) {
      baseH = rect.height - 16;
      baseW = baseH * imgRatio;
    } else {
      baseW = rect.width - 16;
      baseH = baseW / imgRatio;
    }

    state.baseWidth = Math.max(200, baseW);
    state.baseHeight = Math.max(150, baseH);

    els.mapTransformLayer.style.width = state.baseWidth + "px";
    els.mapTransformLayer.style.height = state.baseHeight + "px";
  }

  function clampTransform(tx, ty, scale) {
    const rect = els.mapViewport.getBoundingClientRect();
    const scaledW = state.baseWidth * scale;
    const scaledH = state.baseHeight * scale;

    let nextTx = tx;
    let nextTy = ty;

    if (scaledW <= rect.width) {
      nextTx = (rect.width - scaledW) / 2;
    } else {
      const margin = 48;
      const minTx = rect.width - scaledW - margin;
      const maxTx = margin;
      nextTx = Math.min(maxTx, Math.max(minTx, nextTx));
    }

    if (scaledH <= rect.height) {
      nextTy = (rect.height - scaledH) / 2;
    } else {
      const margin = 48;
      const minTy = rect.height - scaledH - margin;
      const maxTy = margin;
      nextTy = Math.min(maxTy, Math.max(minTy, nextTy));
    }

    return { tx: nextTx, ty: nextTy };
  }

  function applyTransform(options) {
    const opts = options || {};
    if (opts.instant) {
      els.mapViewport.classList.add("is-instant");
    } else {
      els.mapViewport.classList.remove("is-instant");
    }

    const clamped = clampTransform(state.tx, state.ty, state.scale);
    state.tx = clamped.tx;
    state.ty = clamped.ty;

    els.mapTransformLayer.style.transform =
      "translate3d(" + state.tx.toFixed(2) + "px, " + state.ty.toFixed(2) + "px, 0) scale(" + state.scale.toFixed(4) + ")";

    els.zoomPercentBadge.textContent = Math.round(state.scale * 100) + "%";

    if (opts.instant) {
      // Принудительный reflow, чтобы снять класс без анимации
      void els.mapTransformLayer.offsetWidth;
      els.mapViewport.classList.remove("is-instant");
    }
  }

  function resetTransform(options) {
    const rect = els.mapViewport.getBoundingClientRect();
    state.scale = 1;
    state.tx = (rect.width - state.baseWidth) / 2;
    state.ty = (rect.height - state.baseHeight) / 2;
    applyTransform(options);
  }

  function zoomAtPoint(nextScale, clientX, clientY, options) {
    const clampedScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextScale));
    if (Math.abs(clampedScale - state.scale) < 0.001) {
      return;
    }

    const rect = els.mapViewport.getBoundingClientRect();
    const pointX = clientX - rect.left;
    const pointY = clientY - rect.top;

    const worldX = (pointX - state.tx) / state.scale;
    const worldY = (pointY - state.ty) / state.scale;

    state.scale = clampedScale;
    state.tx = pointX - worldX * clampedScale;
    state.ty = pointY - worldY * clampedScale;
    applyTransform(options);
  }

  function zoomAroundCenter(factor) {
    const rect = els.mapViewport.getBoundingClientRect();
    zoomAtPoint(
      state.scale * factor,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      { instant: false }
    );
  }

  function focusOnItem(item) {
    const rect = els.mapViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    // Выбираем комфортный масштаб в зависимости от размера объекта
    const itemPxW = (item.w / 100) * state.baseWidth;
    const itemPxH = (item.h / 100) * state.baseHeight;
    const targetCoverageW = (rect.width * 0.34) / Math.max(itemPxW, 24);
    const targetCoverageH = (rect.height * 0.34) / Math.max(itemPxH, 24);
    const targetScale = Math.min(3.1, Math.max(1.85, Math.min(targetCoverageW, targetCoverageH)));

    const centerX = ((item.x + item.w / 2) / 100) * state.baseWidth;
    const centerY = ((item.y + item.h / 2) / 100) * state.baseHeight;

    state.scale = targetScale;
    state.tx = rect.width / 2 - centerX * targetScale;
    state.ty = rect.height / 2 - centerY * targetScale;

    applyTransform({ instant: false });
  }

  // ------------------------------------------------------------------------
  // Поиск и автодополнение (безопасный DOM через textContent)
  // ------------------------------------------------------------------------
  function searchItems(rawQuery) {
    const query = rawQuery.trim().toLowerCase();
    if (!query) {
      return [];
    }

    const activePlan = getActivePlan();
    const scored = [];
    Object.keys(DATA.plans).forEach(function (planKey) {
      const plan = DATA.plans[planKey];
      if (!plan || !plan.items) {
        return;
      }
      const isCurrentPlan = activePlan === plan;
      plan.items.forEach(function (item) {
        const codeLower = item.code.toLowerCase();
        const titleLower = item.title.toLowerCase();
        const wingLower = item.wing.toLowerCase();
        const descLower = item.description.toLowerCase();
        const typeLabelLower = (DATA.typeLabels[item.type] || "").toLowerCase();
        const keywordsJoined = item.keywords.join(" ").toLowerCase();

        let score = 0;
        if (codeLower === query) {
          score = 100;
        } else if (codeLower.startsWith(query)) {
          score = 80;
        } else if (codeLower.includes(query)) {
          score = 65;
        } else if (titleLower.includes(query)) {
          score = 50;
        } else if (keywordsJoined.includes(query) || typeLabelLower.includes(query)) {
          score = 35;
        } else if (wingLower.includes(query) || descLower.includes(query)) {
          score = 20;
        }

        if (score > 0) {
          scored.push({
            item: item,
            planKey: planKey,
            floor: plan.floor,
            score: score + (isCurrentPlan ? 1 : 0)
          });
        }
      });
    });

    scored.sort(function (a, b) {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.item.code.localeCompare(b.item.code, "ru");
    });

    return scored.map(function (entry) {
      return {
        item: entry.item,
        planKey: entry.planKey,
        floor: entry.floor
      };
    });
  }

  function renderSuggestions(query) {
    const trimmed = query.trim();
    els.searchSuggestions.textContent = "";
    state.highlightedSuggestionIndex = -1;

    if (!trimmed) {
      state.currentMatches = [];
      closeSuggestions();
      return;
    }

    const matches = searchItems(trimmed);
    state.currentMatches = matches;

    if (matches.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "suggestion-empty";
      emptyLi.textContent = "Ничего не найдено по запросу «" + trimmed + "»";
      els.searchSuggestions.appendChild(emptyLi);
      openSuggestions();
      return;
    }

    matches.slice(0, 10).forEach(function (match, index) {
      const item = match.item;
      const li = document.createElement("li");
      li.className = "suggestion-item";
      li.setAttribute("role", "option");
      li.dataset.index = String(index);

      const mainDiv = document.createElement("div");
      mainDiv.className = "suggestion-main";

      const titleSpan = document.createElement("span");
      titleSpan.className = "suggestion-title";
      titleSpan.textContent = item.title;

      const subSpan = document.createElement("span");
      subSpan.className = "suggestion-sub";
      const floorPrefix = match.floor + " этаж";
      const wingText = item.wing.includes("этаж") ? item.wing : floorPrefix + " · " + item.wing;
      subSpan.textContent = wingText + " · " + item.description;

      mainDiv.appendChild(titleSpan);
      mainDiv.appendChild(subSpan);

      const badgeSpan = document.createElement("span");
      badgeSpan.className = "suggestion-badge suggestion-badge--" + item.type;
      badgeSpan.textContent = DATA.typeLabels[item.type] || "";

      li.appendChild(mainDiv);
      li.appendChild(badgeSpan);

      li.addEventListener("mousedown", function (event) {
        event.preventDefault();
        chooseSuggestion(match);
      });

      els.searchSuggestions.appendChild(li);
    });

    openSuggestions();
  }

  function openSuggestions() {
    els.searchSuggestions.hidden = false;
    els.searchInput.setAttribute("aria-expanded", "true");
  }

  function closeSuggestions() {
    els.searchSuggestions.hidden = true;
    els.searchInput.setAttribute("aria-expanded", "false");
    state.highlightedSuggestionIndex = -1;
  }

  function updateHighlightedSuggestion() {
    const rows = els.searchSuggestions.querySelectorAll(".suggestion-item");
    rows.forEach(function (row, idx) {
      const active = idx === state.highlightedSuggestionIndex;
      row.classList.toggle("is-highlighted", active);
      if (active) {
        row.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function chooseSuggestion(match) {
    const item = match.item || match;
    els.searchInput.value = item.code;
    els.searchClearBtn.hidden = false;
    closeSuggestions();
    selectItem(item.id, { planKey: match.planKey, focus: true });
  }

  // ------------------------------------------------------------------------
  // Легенда
  // ------------------------------------------------------------------------
  function syncLegendButtons() {
    els.legendItems.forEach(function (btn) {
      const type = btn.dataset.filterType;
      const active = state.activeTypes.has(type);
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  // ------------------------------------------------------------------------
  // Обработчики событий
  // ------------------------------------------------------------------------
  function bindEvents() {
    els.buildingSelect.addEventListener("change", function () {
      state.buildingId = els.buildingSelect.value;
      populateFloorSelect();
      updateViewAvailability();
    });

    els.floorSelect.addEventListener("change", function () {
      state.floor = Number(els.floorSelect.value);
      updateViewAvailability();
    });

    els.goDefaultBtn.addEventListener("click", function () {
      state.buildingId = DATA.defaultBuildingId;
      state.floor = DATA.defaultFloor;
      els.buildingSelect.value = state.buildingId;
      populateFloorSelect();
      updateViewAvailability();
    });

    // Поиск
    els.searchInput.addEventListener("input", function () {
      const val = els.searchInput.value;
      els.searchClearBtn.hidden = val.length === 0;
      renderSuggestions(val);
    });

    els.searchInput.addEventListener("focus", function () {
      if (els.searchInput.value.trim().length > 0) {
        renderSuggestions(els.searchInput.value);
      }
    });

    els.searchInput.addEventListener("keydown", function (event) {
      const maxIndex = Math.min(state.currentMatches.length, 10) - 1;
      if (event.key === "ArrowDown" && !els.searchSuggestions.hidden && maxIndex >= 0) {
        event.preventDefault();
        state.highlightedSuggestionIndex =
          state.highlightedSuggestionIndex < maxIndex ? state.highlightedSuggestionIndex + 1 : 0;
        updateHighlightedSuggestion();
      } else if (event.key === "ArrowUp" && !els.searchSuggestions.hidden && maxIndex >= 0) {
        event.preventDefault();
        state.highlightedSuggestionIndex =
          state.highlightedSuggestionIndex > 0 ? state.highlightedSuggestionIndex - 1 : maxIndex;
        updateHighlightedSuggestion();
      } else if (event.key === "Escape") {
        closeSuggestions();
      }
    });

    els.searchForm.addEventListener("submit", function (event) {
      event.preventDefault();
      const query = els.searchInput.value.trim();
      if (!query) {
        return;
      }
      const matches = searchItems(query);
      if (matches.length > 0) {
        const chosen =
          state.highlightedSuggestionIndex >= 0 && matches[state.highlightedSuggestionIndex]
            ? matches[state.highlightedSuggestionIndex]
            : matches[0];
        chooseSuggestion(chosen);
      } else {
        renderSuggestions(query);
      }
    });

    els.searchClearBtn.addEventListener("click", function () {
      els.searchInput.value = "";
      els.searchClearBtn.hidden = true;
      closeSuggestions();
      els.searchInput.focus();
    });

    document.addEventListener("click", function (event) {
      if (!event.target.closest(".search-wrapper")) {
        closeSuggestions();
      }
    });

    // Кнопки масштаба и сброса
    els.zoomInBtn.addEventListener("click", function () {
      zoomAroundCenter(ZOOM_STEP);
    });

    els.zoomOutBtn.addEventListener("click", function () {
      zoomAroundCenter(1 / ZOOM_STEP);
    });

    els.resetViewBtn.addEventListener("click", function () {
      resetTransform({ instant: false });
    });

    // Карточка информации
    els.infoCloseBtn.addEventListener("click", function () {
      clearSelection();
    });

    // Легенда
    els.legendToggleBtn.addEventListener("click", function () {
      const expanded = els.legendToggleBtn.getAttribute("aria-expanded") === "true";
      els.legendToggleBtn.setAttribute("aria-expanded", expanded ? "false" : "true");
      els.legendBody.hidden = expanded;
    });

    els.legendItems.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const type = btn.dataset.filterType;
        if (state.activeTypes.has(type)) {
          // Не даём отключить последний активный фильтр случайно, если это единственная категория — вернём все
          if (state.activeTypes.size === 1) {
            state.activeTypes = new Set(["room", "stairs", "wc", "elevator"]);
          } else {
            state.activeTypes.delete(type);
          }
        } else {
          state.activeTypes.add(type);
        }
        syncLegendButtons();
        applyZoneFilterStyles();
      });
    });

    // Перетаскивание мышью и тачем (Pointer Events)
    els.mapViewport.addEventListener("pointerdown", function (event) {
      if (event.button !== 0 && event.pointerType === "mouse") {
        return;
      }
      // Не перехватываем клики по кнопкам управления или карточке
      if (
        event.target.closest(".map-controls-top-right") ||
        event.target.closest(".map-controls-bottom-right") ||
        event.target.closest(".info-card")
      ) {
        return;
      }

      state.isDragging = true;
      state.dragMoved = false;
      state.dragStartX = event.clientX;
      state.dragStartY = event.clientY;
      state.dragStartTx = state.tx;
      state.dragStartTy = state.ty;
      els.mapViewport.classList.add("is-dragging");
    });

    window.addEventListener("pointermove", function (event) {
      if (!state.isDragging) {
        return;
      }
      const dx = event.clientX - state.dragStartX;
      const dy = event.clientY - state.dragStartY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        state.dragMoved = true;
      }
      state.tx = state.dragStartTx + dx;
      state.ty = state.dragStartTy + dy;
      applyTransform({ instant: true });
    });

    function endDrag() {
      if (!state.isDragging) {
        return;
      }
      state.isDragging = false;
      els.mapViewport.classList.remove("is-dragging");
      // Сбрасываем dragMoved после микрозадержки, чтобы обработчик click успел его прочитать
      setTimeout(function () {
        state.dragMoved = false;
      }, 0);
    }

    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);

    // Колесо мыши для масштабирования
    els.mapViewport.addEventListener(
      "wheel",
      function (event) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        zoomAtPoint(state.scale * factor, event.clientX, event.clientY, { instant: true });
      },
      { passive: false }
    );

    // Адаптация при изменении размера окна
    window.addEventListener("resize", function () {
      if (!els.mapViewport.hidden) {
        recomputeBaseSize();
        applyTransform({ instant: true });
      }
    });
  }

  function init() {
    populateBuildingSelect();
    populateFloorSelect();
    bindEvents();
    updateViewAvailability();
  }

  init();
})();
