/**
 * Wishfall / Durality — Frontend Connected to SQLite Backend (/api/*)
 * No bot users: all users register/login via database, share moments,
 * customize profiles (DP + bio + location + interests), follow, and chat.
 */

const USER_KEY = "wishfall_user_v2";

let currentUser = null; // { username, dp_data, bio, tagline, location, interests }
let skyMoments = [];
let recommendedMoments = [];
let activeWish = null;
let paused = false;
let toastTimer;

// 24h Repeat Cap & Crowded Sky Throttle
const SKY_PLAY_KEY = "wishfall_sky_plays_24h";
const CROWDED_MOMENT_THRESHOLD = 15; // >= 15 moments => crowded sky mode
const MAX_ACTIVE_STARS_ON_SCREEN = 6;
let skyLoopTimer = null;

function getSkyPlayLog() {
  try {
    const raw = JSON.parse(localStorage.getItem(SKY_PLAY_KEY) || "{}");
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const cleaned = {};
    Object.entries(raw).forEach(([id, arr]) => {
      if (Array.isArray(arr)) {
        const valid = arr.filter(ts => ts >= cutoff);
        if (valid.length > 0) cleaned[id] = valid;
      }
    });
    return cleaned;
  } catch {
    return {};
  }
}

function get24hMaxRepeats() {
  // Normal: max 10 times in 24h. Crowded sky: reduce repeat to 2 times in 24h.
  return skyMoments.length >= CROWDED_MOMENT_THRESHOLD ? 2 : 10;
}

function getNextSpawnDelayMs() {
  // Add delay when many moments are uploaded so sky stays smooth
  if (skyMoments.length >= 30) return 14000;
  if (skyMoments.length >= CROWDED_MOMENT_THRESHOLD) return 10500;
  return 6000;
}

function canPlayMomentIn24h(momentId) {
  const log = getSkyPlayLog();
  const count = (log[String(momentId)] || []).length;
  return count < get24hMaxRepeats();
}

function recordMomentPlayed(momentId) {
  const log = getSkyPlayLog();
  const key = String(momentId);
  if (!log[key]) log[key] = [];
  log[key].push(Date.now());
  localStorage.setItem(SKY_PLAY_KEY, JSON.stringify(log));
}

const starLayer = document.getElementById("shooting-stars");
const skyCount = document.getElementById("skyCount");
const modal = document.getElementById("wishModal");
const toast = document.getElementById("toast");

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function renderAvatarElement(el, username, dpData) {
  if (!el) return;
  if (dpData) {
    el.innerHTML = `<img src="${dpData}" alt="${escapeHTML(username)}" />`;
  } else {
    el.textContent = (username || "U").charAt(0).toUpperCase();
  }
}

async function apiGet(url) {
  const res = await fetch(url);
  return res.json();
}

async function apiPost(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

// ============================================================================
// LOGIN & REGISTRATION (REAL USERS IN DATABASE — NO BOT USERS)
// ============================================================================
function applyLoggedInUser(user) {
  currentUser = user;
  localStorage.setItem(USER_KEY, user.username);

  document.getElementById("userId").textContent = user.username;
  renderAvatarElement(document.getElementById("avatarInitial"), user.username, user.dp_data);
  document.getElementById("myProfileTagline").textContent = user.tagline || "";

  document.getElementById("welcomeBlock").classList.add("move-upward");

  const loginPanel = document.getElementById("loginPanel");
  loginPanel.classList.add("fade-out");
  setTimeout(() => {
    loginPanel.classList.add("hidden");
    document.getElementById("profilePanel").classList.remove("hidden");
    document.getElementById("composerPanel").classList.remove("hidden");
    document.getElementById("bottomDock").classList.remove("hidden");
    refreshUserActivity();
    updateChatBadge();
  }, 400);
}

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = document.getElementById("loginUsername").value.trim();
  const password = document.getElementById("loginPassword").value;
  if (!username || !password) return;

  try {
    const res = await apiPost("/api/login", { username, password });
    if (!res.success) {
      showToast(res.error || "Login failed");
      return;
    }
    applyLoggedInUser(res.user);
    showToast(res.isNew ? `Registered & entered sky as ${res.user.username} ✦` : `Welcome back, ${res.user.username} ✦`);
  } catch {
    showToast("Server error during login");
  }
});

// ============================================================================
// TOP-LEFT PROFILE PANEL (ACTIVITY, MOMENTS, FOLLOWERS/FOLLOWING)
// ============================================================================
async function refreshUserActivity(tab = document.querySelector(".profile-tab.active")?.dataset.tab || "activity") {
  if (!currentUser) return;
  try {
    const res = await apiGet(`/api/user/activity?username=${encodeURIComponent(currentUser.username)}`);
    if (!res.success) return;

    document.getElementById("myFollowersCount").textContent = res.followersCount ?? 0;
    document.getElementById("myFollowingCount").textContent = res.followingCount ?? 0;

    const container = document.getElementById("profileContent");

    if (tab === "foryou") {
      const recRes = await apiGet(`/api/moments/recommended?username=${encodeURIComponent(currentUser.username)}`);
      recommendedMoments = (recRes.success && recRes.moments) ? recRes.moments : [];
      if (recommendedMoments.length === 0) {
        container.innerHTML = `<div class="empty-state">Open a few stars or add interests in Edit Profile to get personalized moments!</div>`;
        return;
      }
      container.innerHTML = "";
      recommendedMoments.forEach(item => {
        const div = document.createElement("div");
        div.className = "activity-item";
        div.style.cursor = "pointer";
        div.innerHTML = `
          <strong>✨ ${escapeHTML(item.title)}</strong>
          <span>by ${escapeHTML(item.author)} · ${item.matchScore > 1 ? "Matches your interests" : "Suggested for you"}</span>
        `;
        div.addEventListener("click", () => openWish(item.id));
        container.appendChild(div);
      });
      return;
    }

    const list = tab === "made" ? res.made : res.activity;

    if (!list || list.length === 0) {
      container.innerHTML = `<div class="empty-state">${
        tab === "made"
          ? "The moments you share will gather here."
          : "Open a shooting star or react to a moment. Your collected moments will appear here."
      }</div>`;
      return;
    }

    container.innerHTML = "";
    list.forEach(item => {
      const div = document.createElement("div");
      div.className = "activity-item";
      div.style.cursor = "pointer";
      div.innerHTML = `
        <strong>${escapeHTML(item.title)}</strong>
        <span>${
          tab === "made"
            ? "Shared by you"
            : `${item.reacted ? "♥ Reacted" : "✧ Opened"} · ${escapeHTML(item.author)}`
        }</span>
      `;
      div.addEventListener("click", () => openWish(item.id));
      container.appendChild(div);
    });
  } catch (err) {
    console.error(err);
  }
}

document.querySelectorAll(".profile-tab").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".profile-tab").forEach(b => b.classList.toggle("active", b === button));
    refreshUserActivity(button.dataset.tab);
  });
});

// ============================================================================
// EDIT PROFILE MODAL (DP UPLOAD + BIO + TAGLINE + LOCATION + INTERESTS)
// ============================================================================
const editProfileModal = document.getElementById("editProfileModal");
let pendingDpData = null;

function openEditProfileModal() {
  if (!currentUser) return;
  pendingDpData = currentUser.dp_data || "";
  renderAvatarElement(document.getElementById("editDpPreview"), currentUser.username, pendingDpData);
  document.getElementById("editTagline").value = currentUser.tagline || "";
  document.getElementById("editBio").value = currentUser.bio || "";
  document.getElementById("editLocation").value = currentUser.location || "";
  document.getElementById("editInterests").value = currentUser.interests || "";
  document.getElementById("editDpInput").value = "";

  editProfileModal.classList.add("open");
  editProfileModal.setAttribute("aria-hidden", "false");
}

function closeEditProfileModal() {
  editProfileModal.classList.remove("open");
  editProfileModal.setAttribute("aria-hidden", "true");
}

document.getElementById("editDpInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      // Resize to 240x240 JPEG so DB handles 1k+ users smoothly
      const canvas = document.createElement("canvas");
      const size = 240;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      pendingDpData = canvas.toDataURL("image/jpeg", 0.82);
      renderAvatarElement(document.getElementById("editDpPreview"), currentUser.username, pendingDpData);
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
});

document.getElementById("removeDpBtn").addEventListener("click", () => {
  pendingDpData = "";
  renderAvatarElement(document.getElementById("editDpPreview"), currentUser?.username || "U", "");
});

document.getElementById("editProfileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const res = await apiPost("/api/profile/update", {
    username: currentUser.username,
    dp_data: pendingDpData,
    tagline: document.getElementById("editTagline").value.trim(),
    bio: document.getElementById("editBio").value.trim(),
    location: document.getElementById("editLocation").value.trim(),
    interests: document.getElementById("editInterests").value.trim(),
  });
  if (res.success) {
    currentUser = res.user;
    renderAvatarElement(document.getElementById("avatarInitial"), currentUser.username, currentUser.dp_data);
    document.getElementById("myProfileTagline").textContent = currentUser.tagline || "";
    closeEditProfileModal();
    showToast("Profile updated ✦");
  } else {
    showToast(res.error || "Failed to save profile");
  }
});

document.getElementById("openEditProfileBtn").addEventListener("click", openEditProfileModal);
document.getElementById("closeEditProfileModal").addEventListener("click", closeEditProfileModal);
document.getElementById("cancelEditProfileBtn").addEventListener("click", closeEditProfileModal);
editProfileModal.addEventListener("click", e => { if (e.target === editProfileModal) closeEditProfileModal(); });

// ============================================================================
// SHOOTING STAR ANIMATION (Up-to-Down Diagonal + Pinpoint Flare + Tapered Tail)
// ============================================================================
function getRandomTrajectory() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const padX = 240;
  const padY = 90;

  const leftToRight = Math.random() < 0.5;
  let startX, startY, endX, endY;

  if (leftToRight) {
    startX = Math.random() < 0.5 ? -padX : w * (0.05 + Math.random() * 0.45);
    startY = startX < 0 ? h * (0.04 + Math.random() * 0.28) : -padY;
    endX = startX + w * (0.55 + Math.random() * 0.45) + padX;
    endY = startY + h * (0.65 + Math.random() * 0.35) + padY;
  } else {
    startX = Math.random() < 0.5 ? w + padX : w * (0.5 + Math.random() * 0.45);
    startY = startX > w ? h * (0.04 + Math.random() * 0.28) : -padY;
    endX = startX - w * (0.55 + Math.random() * 0.45) - padX;
    endY = startY + h * (0.65 + Math.random() * 0.35) + padY;
  }

  const angleDeg = Math.atan2(endY - startY, endX - startX) * (180 / Math.PI);
  return { startX, startY, endX, endY, angleDeg };
}

function spawnShootingStar(moment, bypassRepeatCap = false) {
  if (!moment) return;
  if (!bypassRepeatCap && !canPlayMomentIn24h(moment.id)) return;
  if (!bypassRepeatCap && starLayer.querySelectorAll(".shooting-star").length >= MAX_ACTIVE_STARS_ON_SCREEN) {
    return; // Prevent overcrowding the sky
  }
  if (!bypassRepeatCap) recordMomentPlayed(moment.id);

  const star = document.createElement("button");
  star.className = "shooting-star";
  star.type = "button";
  star.setAttribute("aria-label", `Open moment: ${moment.title}`);

  const { startX, startY, endX, endY, angleDeg } = getRandomTrajectory();
  const durationSec = 18 + Math.random() * 8;

  star.style.setProperty("--start-x", `${Math.round(startX)}px`);
  star.style.setProperty("--start-y", `${Math.round(startY)}px`);
  star.style.setProperty("--end-x", `${Math.round(endX)}px`);
  star.style.setProperty("--end-y", `${Math.round(endY)}px`);
  star.style.setProperty("--tail-angle", `${angleDeg.toFixed(1)}deg`);
  star.style.setProperty("--duration", `${durationSec.toFixed(1)}s`);
  star.style.animationPlayState = paused ? "paused" : "running";

  star.innerHTML = `
    <span class="star-core"><span class="star-tail"></span></span>
    <span class="star-heading-pill">${escapeHTML(moment.title)}</span>
  `;

  star.addEventListener("click", () => openWish(moment.id));
  star.addEventListener("animationend", () => star.remove());
  starLayer.appendChild(star);
}

async function loadSkyMoments() {
  try {
    const viewer = currentUser ? `&viewer=${encodeURIComponent(currentUser.username)}` : "";
    const res = await apiGet(`/api/moments?_=1${viewer}`);
    if (res.success) {
      skyMoments = res.moments || [];
      skyCount.textContent = skyMoments.length;
      starLayer.innerHTML = "";
      const initialDelay = skyMoments.length >= CROWDED_MOMENT_THRESHOLD ? 3200 : 2000;
      skyMoments.slice(0, 5).forEach((m, i) => {
        setTimeout(() => spawnShootingStar(m), i * initialDelay);
      });
    }
    if (currentUser) {
      const recRes = await apiGet(`/api/moments/recommended?username=${encodeURIComponent(currentUser.username)}`);
      if (recRes.success) recommendedMoments = recRes.moments || [];
    }
  } catch (err) {
    console.error(err);
  }
}

function scheduleNextStar() {
  clearTimeout(skyLoopTimer);
  skyLoopTimer = setTimeout(() => {
    if (!paused && skyMoments.length > 0) {
      // Mix interest-based recommendations (40% chance when available) + sky moments, respecting 24h repeat cap
      const pool = (recommendedMoments.length > 0 && Math.random() < 0.4)
        ? recommendedMoments
        : skyMoments;
      const eligible = pool.filter(m => canPlayMomentIn24h(m.id));
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(Math.random() * eligible.length)];
        spawnShootingStar(chosen);
      }
    }
    scheduleNextStar();
  }, getNextSpawnDelayMs());
}
scheduleNextStar();

// ============================================================================
// MOMENT MODAL & REACTIONS
// ============================================================================
async function openWish(id) {
  let moment = skyMoments.find(w => String(w.id) === String(id));
  if (!moment) {
    await loadSkyMoments();
    moment = skyMoments.find(w => String(w.id) === String(id));
  }
  if (!moment) return;
  activeWish = moment;

  if (currentUser) {
    apiPost("/api/moments/open", { moment_id: Number(moment.id), username: currentUser.username })
      .then(() => refreshUserActivity());
  }

  document.getElementById("modalSenderName").textContent = moment.author || "Unknown";
  document.getElementById("modalTitle").textContent = moment.title;
  document.getElementById("modalBody").textContent = moment.text;
  document.getElementById("reactionCount").textContent = `${moment.reactions} reaction${moment.reactions === 1 ? "" : "s"}`;

  const card = document.getElementById("wishModalCard");
  const mediaCol = document.getElementById("modalMediaCol");
  if (moment.mediaData && moment.mediaType) {
    card.classList.add("has-media");
    mediaCol.classList.remove("hidden");
    if (moment.mediaType === "video") {
      mediaCol.innerHTML = `<video src="${moment.mediaData}" controls autoplay muted playsinline></video>`;
    } else {
      mediaCol.innerHTML = `<img src="${moment.mediaData}" alt="${escapeHTML(moment.title)}" />`;
    }
  } else {
    card.classList.remove("has-media");
    mediaCol.classList.add("hidden");
    mediaCol.innerHTML = "";
  }

  const reacted = Boolean(moment.reactedByViewer);
  const button = document.getElementById("reactButton");
  button.classList.toggle("reacted", reacted);
  button.innerHTML = reacted ? "♥ <span>You've sent love</span>" : "♡ <span>Send a little love</span>";

  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
}

function closeWish() {
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  activeWish = null;
}

document.getElementById("closeModal").addEventListener("click", closeWish);
document.getElementById("modalSenderName").addEventListener("click", () => {
  if (!activeWish || !activeWish.author) return;
  const author = activeWish.author;
  closeWish();
  openUserProfile(author, "moments");
});
modal.addEventListener("click", e => { if (e.target === modal) closeWish(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeWish(); });

document.getElementById("reactButton").addEventListener("click", async () => {
  if (!activeWish) return;
  if (!currentUser) {
    showToast("Please login first to react");
    return;
  }
  const res = await apiPost("/api/moments/react", {
    moment_id: Number(activeWish.id),
    username: currentUser.username,
  });
  if (res.success) {
    activeWish.reactedByViewer = res.reacted;
    activeWish.reactions = res.reactions;
    const button = document.getElementById("reactButton");
    button.classList.toggle("reacted", res.reacted);
    button.innerHTML = res.reacted ? "♥ <span>You've sent love</span>" : "♡ <span>Send a little love</span>";
    document.getElementById("reactionCount").textContent = `${res.reactions} reaction${res.reactions === 1 ? "" : "s"}`;
    refreshUserActivity();
  }
});

// ============================================================================
// PAUSE & 24H REPLAY SKY & POST-LOGIN COMPOSER
// ============================================================================
document.getElementById("pauseStars").addEventListener("click", () => {
  paused = !paused;
  starLayer.querySelectorAll(".shooting-star").forEach(star => {
    star.style.animationPlayState = paused ? "paused" : "running";
  });
  document.getElementById("pauseIcon").textContent = paused ? "▶" : "Ⅱ";
  document.getElementById("pauseText").textContent = paused ? "Resume sky" : "Pause sky";
});

document.getElementById("replaySkyBtn").addEventListener("click", async () => {
  const viewer = currentUser ? `&viewer=${encodeURIComponent(currentUser.username)}` : "";
  const res = await apiGet(`/api/moments?hours=24${viewer}`);
  if (!res.success || !res.moments || res.moments.length === 0) {
    showToast("No moments in the past 24 hours to replay.");
    return;
  }
  if (paused) {
    paused = false;
    document.getElementById("pauseIcon").textContent = "Ⅱ";
    document.getElementById("pauseText").textContent = "Pause sky";
  }
  starLayer.innerHTML = "";
  const replayDelay = res.moments.length >= CROWDED_MOMENT_THRESHOLD ? 2600 : 1400;
  res.moments.forEach((moment, idx) => {
    setTimeout(() => spawnShootingStar(moment, true), idx * replayDelay);
  });
  showToast(`Replaying ${res.moments.length} moment${res.moments.length === 1 ? "" : "s"} from the past 24h ✦`);
});

document.getElementById("homeButton").addEventListener("click", () => closeWish());

const wishTextEl = document.getElementById("wishText");
wishTextEl.addEventListener("input", () => {
  document.getElementById("charCount").textContent = `${wishTextEl.value.length} / 280`;
});

let pendingMomentMedia = { type: "", data: "" };
const momentMediaInput = document.getElementById("momentMediaInput");
const momentMediaStatus = document.getElementById("momentMediaStatus");
const clearMomentMediaBtn = document.getElementById("clearMomentMediaBtn");

function resetMomentMedia() {
  pendingMomentMedia = { type: "", data: "" };
  momentMediaInput.value = "";
  momentMediaStatus.textContent = "";
  clearMomentMediaBtn.classList.add("hidden");
}

clearMomentMediaBtn.addEventListener("click", resetMomentMedia);

momentMediaInput.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  if (file.type.startsWith("image/")) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 900;
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        pendingMomentMedia = { type: "image", data: canvas.toDataURL("image/jpeg", 0.84) };
        momentMediaStatus.textContent = `📷 ${file.name}`;
        clearMomentMediaBtn.classList.remove("hidden");
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  } else if (file.type.startsWith("video/")) {
    const objUrl = URL.createObjectURL(file);
    const vid = document.createElement("video");
    vid.preload = "metadata";
    vid.onloadedmetadata = () => {
      URL.revokeObjectURL(objUrl);
      if (vid.duration > 10.0) {
        showToast("Video must be 10 seconds or less!");
        resetMomentMedia();
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        pendingMomentMedia = { type: "video", data: ev.target.result };
        momentMediaStatus.textContent = `🎥 ${file.name} (${vid.duration.toFixed(1)}s)`;
        clearMomentMediaBtn.classList.remove("hidden");
      };
      reader.readAsDataURL(file);
    };
    vid.onerror = () => {
      URL.revokeObjectURL(objUrl);
      showToast("Could not read video file");
      resetMomentMedia();
    };
    vid.src = objUrl;
  } else {
    showToast("Please select an image or video file");
    resetMomentMedia();
  }
});

document.getElementById("wishForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) {
    showToast("Please login first");
    return;
  }
  const title = document.getElementById("wishTitle").value.trim();
  const text = wishTextEl.value.trim();
  if (!title || !text) return;

  const res = await apiPost("/api/moments", {
    author: currentUser.username,
    title,
    text,
    media_type: pendingMomentMedia.type,
    media_data: pendingMomentMedia.data,
  });
  if (res.success) {
    skyMoments.unshift(res.moment);
    skyCount.textContent = skyMoments.length;
    spawnShootingStar(res.moment);
    e.target.reset();
    resetMomentMedia();
    document.getElementById("charCount").textContent = "0 / 280";
    refreshUserActivity("made");
    document.querySelectorAll(".profile-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === "made"));
    showToast("Your moment has joined the night sky ✦");
  } else {
    showToast(res.error || "Failed to share moment");
  }
});

// ============================================================================
// SEARCH REGISTERED USERS
// ============================================================================
const searchModal = document.getElementById("searchModal");

async function renderSearchResults(query = "") {
  const list = document.getElementById("searchResultsList");
  const viewer = currentUser ? currentUser.username : "";
  const res = await apiGet(`/api/users/search?q=${encodeURIComponent(query)}&viewer=${encodeURIComponent(viewer)}`);
  if (!res.success || !res.users || res.users.length === 0) {
    list.innerHTML = `<div class="empty-state">No registered users found${query ? ` matching "${escapeHTML(query)}"` : ""}.</div>`;
    return;
  }

  list.innerHTML = "";
  res.users.forEach(u => {
    const isMe = currentUser && u.username.toLowerCase() === currentUser.username.toLowerCase();
    const card = document.createElement("div");
    card.className = "user-search-card";
    card.innerHTML = `
      <div class="user-search-top">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <div class="avatar" style="width:38px;height:38px;font-size:17px;" data-search-avatar></div>
          <div class="user-search-info user-search-info-clickable" data-openprofile="${escapeHTML(u.username)}">
            <h4>${escapeHTML(u.username)} ${isMe ? '<small style="color:#8ff1d0;font-size:11px;">(You)</small>' : ''}</h4>
            <div class="user-search-stats">${u.followersCount} follower${u.followersCount === 1 ? "" : "s"} &bull; ${u.followingCount} following &bull; ${u.momentsCount} moment${u.momentsCount === 1 ? "" : "s"}</div>
          </div>
        </div>
        <div class="user-search-actions">
          <button type="button" class="btn-small-pill" data-openprofile="${escapeHTML(u.username)}">View Profile</button>
          ${isMe ? "" : `
            <button type="button" class="btn-small-pill ${u.isFollowing ? "active" : ""}" data-follow="${escapeHTML(u.username)}">
              ${u.isFollowing ? "✓ Following" : "+ Follow"}
            </button>
            <button type="button" class="btn-small-pill ${u.chatStatus === "accepted" ? "active" : ""}" data-chatreq="${escapeHTML(u.username)}">
              ${u.chatStatus === "accepted" ? "💬 Chat" : (u.chatStatus === "pending" ? "⏳ Requested" : "💬 Request")}
            </button>
          `}
        </div>
      </div>
      ${u.bio ? `<p style="font-size:11.5px;color:#cbd5e1;margin:0 0 8px;">${escapeHTML(u.bio)}</p>` : ""}
      <div class="user-moments-mini">
        ${u.recentMoments.length === 0
          ? `<span style="font-size:11px;color:#828cac;">No moments shared yet.</span>`
          : u.recentMoments.map(m => `
              <div class="mini-moment-row" data-openwish="${m.id}">
                <span>✦ ${escapeHTML(m.title)}</span>
                <span style="color:#91a8f5;">Open →</span>
              </div>
            `).join("")
        }
      </div>
    `;

    renderAvatarElement(card.querySelector("[data-search-avatar]"), u.username, u.dp_data);

    card.querySelectorAll("[data-openprofile]").forEach(el => {
      el.addEventListener("click", () => {
        closeSearch();
        openUserProfile(el.dataset.openprofile, "moments");
      });
    });

    const followBtn = card.querySelector("[data-follow]");
    if (followBtn) {
      followBtn.addEventListener("click", async () => {
        await apiPost("/api/follow/toggle", { follower: currentUser.username, target: u.username });
        refreshUserActivity();
        renderSearchResults(document.getElementById("userSearchInput").value);
      });
    }

    const chatBtn = card.querySelector("[data-chatreq]");
    if (chatBtn) {
      chatBtn.addEventListener("click", async () => {
        if (u.chatStatus === "accepted") {
          closeSearch();
          openChats(u.username);
          return;
        }
        const r = await apiPost("/api/chat/request", { from_user: currentUser.username, to_user: u.username });
        if (r.success) {
          renderSearchResults(document.getElementById("userSearchInput").value);
          showToast(`Chat request sent to ${u.username} ✦`);
        }
      });
    }

    card.querySelectorAll("[data-openwish]").forEach(row => {
      row.addEventListener("click", () => {
        closeSearch();
        openWish(row.dataset.openwish);
      });
    });

    list.appendChild(card);
  });
}

function openSearch() {
  renderSearchResults(document.getElementById("userSearchInput").value);
  searchModal.classList.add("open");
  searchModal.setAttribute("aria-hidden", "false");
}
function closeSearch() {
  searchModal.classList.remove("open");
  searchModal.setAttribute("aria-hidden", "true");
}

document.getElementById("openSearchBtn").addEventListener("click", openSearch);
document.getElementById("closeSearchModal").addEventListener("click", closeSearch);
searchModal.addEventListener("click", e => { if (e.target === searchModal) closeSearch(); });
document.getElementById("userSearchInput").addEventListener("input", e => renderSearchResults(e.target.value));

// ============================================================================
// USER PROFILE MODAL (DP, BIO, EXTRAS, MOMENTS, FOLLOWERS, FOLLOWING)
// ============================================================================
const userProfileModal = document.getElementById("userProfileModal");
let activeProfileUser = null;
let activeProfileTab = "moments";

async function openUserProfile(targetUser, tab = "moments") {
  activeProfileUser = targetUser;
  activeProfileTab = tab;
  await renderUserProfileModal();
  userProfileModal.classList.add("open");
  userProfileModal.setAttribute("aria-hidden", "false");
}

function closeUserProfile() {
  userProfileModal.classList.remove("open");
  userProfileModal.setAttribute("aria-hidden", "true");
}

async function renderUserProfileModal() {
  if (!activeProfileUser) return;
  const viewer = currentUser ? currentUser.username : "";
  const res = await apiGet(`/api/users/profile?username=${encodeURIComponent(activeProfileUser)}&viewer=${encodeURIComponent(viewer)}`);
  if (!res.success || !res.profile) {
    showToast("User profile not found");
    return;
  }

  const p = res.profile;
  const isMe = currentUser && p.username.toLowerCase() === currentUser.username.toLowerCase();

  renderAvatarElement(document.getElementById("profileModalAvatar"), p.username, p.dp_data);
  document.getElementById("profileModalBadge").textContent = p.tagline || (isMe ? "YOUR PROFILE" : "SKY EXPLORER");
  document.getElementById("profileModalUsername").textContent = p.username;
  document.getElementById("upMomentsCount").textContent = p.moments.length;
  document.getElementById("upFollowersCount").textContent = p.followers.length;
  document.getElementById("upFollowingCount").textContent = p.following.length;

  // Bio & extra info
  const bioCard = document.getElementById("profileModalBioCard");
  const bioText = document.getElementById("profileModalBio");
  const extras = document.getElementById("profileModalExtras");
  const hasExtras = Boolean(p.bio || p.location || p.interests);
  bioCard.classList.toggle("hidden", !hasExtras);
  bioText.textContent = p.bio || "";
  extras.innerHTML = "";
  if (p.location) extras.innerHTML += `<span class="up-tag-chip">📍 ${escapeHTML(p.location)}</span>`;
  if (p.interests) extras.innerHTML += `<span class="up-tag-chip">✨ ${escapeHTML(p.interests)}</span>`;

  // Actions
  const actionsEl = document.getElementById("profileModalActions");
  if (isMe) {
    actionsEl.innerHTML = `<button type="button" class="btn-small-pill active" id="upEditProfileBtn">✏️ Edit Profile</button>`;
    document.getElementById("upEditProfileBtn").addEventListener("click", () => {
      closeUserProfile();
      openEditProfileModal();
    });
  } else if (currentUser) {
    actionsEl.innerHTML = `
      <button type="button" class="btn-small-pill ${p.isFollowing ? "active" : ""}" id="upFollowBtn">
        ${p.isFollowing ? "✓ Following" : "+ Follow"}
      </button>
      <button type="button" class="btn-small-pill ${p.chatStatus === "accepted" ? "active" : ""}" id="upChatBtn">
        ${p.chatStatus === "accepted" ? "💬 Chat" : (p.chatStatus === "pending" ? "⏳ Requested" : "💬 Chat Request")}
      </button>
    `;
    document.getElementById("upFollowBtn").addEventListener("click", async () => {
      await apiPost("/api/follow/toggle", { follower: currentUser.username, target: p.username });
      refreshUserActivity();
      renderUserProfileModal();
    });
    document.getElementById("upChatBtn").addEventListener("click", async () => {
      if (p.chatStatus === "accepted") {
        closeUserProfile();
        openChats(p.username);
        return;
      }
      await apiPost("/api/chat/request", { from_user: currentUser.username, to_user: p.username });
      renderUserProfileModal();
      showToast(`Chat request sent to ${p.username} ✦`);
    });
  } else {
    actionsEl.innerHTML = "";
  }

  document.querySelectorAll(".up-stat-pill").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.uptab === activeProfileTab);
  });

  const content = document.getElementById("userProfileTabContent");
  content.innerHTML = "";
  if (activeProfileTab === "moments") {
    if (p.moments.length === 0) {
      content.innerHTML = `<div class="empty-state">No moments shared yet.</div>`;
    } else {
      p.moments.forEach(m => {
        const row = document.createElement("div");
        row.className = "mini-moment-row";
        row.innerHTML = `<span>✦ ${escapeHTML(m.title)}</span><span style="color:#91a8f5;">♡ ${m.reactions}</span>`;
        row.addEventListener("click", () => {
          closeUserProfile();
          openWish(m.id);
        });
        content.appendChild(row);
      });
    }
  } else {
    const listUsers = activeProfileTab === "followers" ? p.followers : p.following;
    if (listUsers.length === 0) {
      content.innerHTML = `<div class="empty-state">${activeProfileTab === "followers" ? "No followers yet." : "Not following anyone yet."}</div>`;
    } else {
      listUsers.forEach(person => {
        const row = document.createElement("div");
        row.className = "mini-moment-row";
        row.innerHTML = `<span>✦ ${escapeHTML(person)}</span><span style="color:#91a8f5;">Open profile →</span>`;
        row.addEventListener("click", () => openUserProfile(person, "moments"));
        content.appendChild(row);
      });
    }
  }
}

document.querySelectorAll(".up-stat-pill").forEach(btn => {
  btn.addEventListener("click", () => {
    activeProfileTab = btn.dataset.uptab;
    renderUserProfileModal();
  });
});

document.getElementById("closeUserProfileModal").addEventListener("click", closeUserProfile);
userProfileModal.addEventListener("click", e => { if (e.target === userProfileModal) closeUserProfile(); });

document.getElementById("myProfileOpenBtn").addEventListener("click", () => openUserProfile(currentUser.username, "moments"));
document.getElementById("myFollowersBtn").addEventListener("click", () => openUserProfile(currentUser.username, "followers"));
document.getElementById("myFollowingBtn").addEventListener("click", () => openUserProfile(currentUser.username, "following"));

// ============================================================================
// CHATS & REQUESTS (REAL DATABASE BACKEND)
// ============================================================================
const chatsModal = document.getElementById("chatsModal");
let activeChatPartner = null;

async function updateChatBadge() {
  if (!currentUser) return;
  const res = await apiGet(`/api/chats?username=${encodeURIComponent(currentUser.username)}`);
  if (!res.success) return;
  const badge = document.getElementById("chatBadge");
  const count = (res.incoming || []).length;
  if (count > 0) {
    badge.textContent = count;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

async function renderChatsUI() {
  if (!currentUser) return;
  const res = await apiGet(`/api/chats?username=${encodeURIComponent(currentUser.username)}`);
  if (!res.success) return;

  const reqList = document.getElementById("chatRequestsList");
  const activeList = document.getElementById("activeChatsList");
  const incoming = res.incoming || [];
  const outgoing = res.outgoing || [];
  const partners = res.partners || [];

  if (incoming.length === 0 && outgoing.length === 0) {
    reqList.innerHTML = `<div style="font-size:11px;color:#828cac;">No pending requests.</div>`;
  } else {
    reqList.innerHTML = "";
    incoming.forEach(req => {
      const div = document.createElement("div");
      div.className = "chat-req-item";
      div.innerHTML = `
        <div><strong>${escapeHTML(req.from)}</strong> wants to chat</div>
        <div class="req-actions">
          <button type="button" class="btn-small-pill active" data-accept="${req.id}">Accept</button>
          <button type="button" class="btn-small-pill" data-decline="${req.id}">Decline</button>
        </div>
      `;
      div.querySelector("[data-accept]").addEventListener("click", async () => {
        await apiPost("/api/chat/respond", { request_id: req.id, action: "accepted" });
        activeChatPartner = req.from;
        updateChatBadge();
        renderChatsUI();
        showToast(`Accepted chat with ${req.from}!`);
      });
      div.querySelector("[data-decline]").addEventListener("click", async () => {
        await apiPost("/api/chat/respond", { request_id: req.id, action: "declined" });
        updateChatBadge();
        renderChatsUI();
      });
      reqList.appendChild(div);
    });

    outgoing.forEach(req => {
      const div = document.createElement("div");
      div.className = "chat-req-item";
      div.innerHTML = `<div style="color:#9baef5;">Sent to <strong>${escapeHTML(req.to)}</strong> (Pending)</div>`;
      reqList.appendChild(div);
    });
  }

  if (partners.length === 0) {
    activeList.innerHTML = `<div style="font-size:11px;color:#828cac;">No active chats yet.</div>`;
  } else {
    activeList.innerHTML = "";
    partners.forEach(p => {
      const div = document.createElement("div");
      div.className = `active-chat-item ${activeChatPartner === p ? "selected" : ""}`;
      div.textContent = `✦ ${p}`;
      div.addEventListener("click", () => {
        activeChatPartner = p;
        renderChatsUI();
      });
      activeList.appendChild(div);
    });
  }

  await renderChatThread();
}

async function renderChatThread() {
  const header = document.getElementById("chatThreadHeader");
  const area = document.getElementById("chatMessagesArea");
  const form = document.getElementById("chatMessageForm");

  if (!activeChatPartner || !currentUser) {
    header.textContent = "Select an accepted chat to message";
    area.innerHTML = `<div class="empty-state">Accept a chat request or send one from Search to start chatting.</div>`;
    form.classList.add("hidden");
    return;
  }

  header.textContent = `Chatting with ${activeChatPartner}`;
  form.classList.remove("hidden");
  const res = await apiGet(`/api/chats/messages?user1=${encodeURIComponent(currentUser.username)}&user2=${encodeURIComponent(activeChatPartner)}`);
  const msgs = (res.success && res.messages) ? res.messages : [];

  if (msgs.length === 0) {
    area.innerHTML = `<div class="empty-state">Say hello to ${escapeHTML(activeChatPartner)}!</div>`;
  } else {
    area.innerHTML = msgs.map(m => `
      <div class="chat-bubble ${m.from.toLowerCase() === currentUser.username.toLowerCase() ? "mine" : "theirs"}">
        ${escapeHTML(m.text)}
      </div>
    `).join("");
    area.scrollTop = area.scrollHeight;
  }
}

document.getElementById("chatMessageForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeChatPartner || !currentUser) return;
  const input = document.getElementById("chatMessageInput");
  const text = input.value.trim();
  if (!text) return;

  const res = await apiPost("/api/chats/send", {
    from_user: currentUser.username,
    to_user: activeChatPartner,
    text,
  });
  if (res.success) {
    input.value = "";
    renderChatThread();
  } else {
    showToast(res.error || "Failed to send");
  }
});

function openChats(partner = null) {
  if (partner) activeChatPartner = partner;
  renderChatsUI();
  chatsModal.classList.add("open");
  chatsModal.setAttribute("aria-hidden", "false");
}
function closeChats() {
  chatsModal.classList.remove("open");
  chatsModal.setAttribute("aria-hidden", "true");
}

document.getElementById("openChatsBtn").addEventListener("click", () => openChats());
document.getElementById("closeChatsModal").addEventListener("click", closeChats);
chatsModal.addEventListener("click", e => { if (e.target === chatsModal) closeChats(); });

// Poll chat messages & requests gently every 4 seconds when logged in
setInterval(() => {
  if (!currentUser) return;
  updateChatBadge();
  if (chatsModal.classList.contains("open") && activeChatPartner) {
    renderChatThread();
  }
}, 4000);

// ============================================================================
// BACKGROUND TWINKLING STARFIELD
// ============================================================================
const canvas = document.getElementById("starfield");
const ctx = canvas.getContext("2d");
let dust = [];

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  canvas.style.width = innerWidth + "px";
  canvas.style.height = innerHeight + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  dust = Array.from({ length: Math.floor((innerWidth * innerHeight) / 4200) }, () => ({
    x: Math.random() * innerWidth,
    y: Math.random() * innerHeight,
    r: Math.random() * 1.25 + 0.25,
    phase: Math.random() * Math.PI * 2,
    speed: Math.random() * 0.018 + 0.004
  }));
}

function drawDust() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const t = performance.now() / 1000;
  for (const s of dust) {
    const alpha = 0.25 + (Math.sin(t * s.speed * 18 + s.phase) + 1) * 0.28;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(211,222,255,${alpha})`;
    ctx.fill();
  }
  requestAnimationFrame(drawDust);
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();
drawDust();
loadSkyMoments();
