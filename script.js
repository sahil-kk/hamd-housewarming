(() => {
  "use strict";

  const EVENT = {
    homeName: "Evora Royale",
    hosts: "Shahdadh & Shaheena",
    dateISO: "2026-12-24T11:00:00+05:30",
    mapUrl: "https://maps.app.goo.gl/9EeK4nobbML4uHXz8",
    calendarStart: "20261224T110000",
    calendarEnd: "20261224T140000",
    ytVideoId: "ZAgnSMJG7vk",
    ytStartSeconds: 14,
    ytEndSeconds: 106, // 1:46
    localMp3Url: "", // Optional: set to local MP3 path if you place an MP3 locally
  };

  const GALLERY = [
    {
      src: "assets/hamd-veranda.webp",
      alt: "Veranda and chandelier view of Evora Royale",
      caption: "Evora Royale",
    },
    {
      src: "assets/hamd-exterior.webp",
      alt: "Twilight view of the grand neo-classical portico of Evora Royale",
      caption: "Evora Royale",
    },
  ];

  // DOM Elements
  const gatefold = document.getElementById("gatefold");
  const enterHamdBtn = document.getElementById("enterHamdBtn");
  const monograph = document.getElementById("experience");
  const coverHero = document.querySelector(".cover-hero");
  const progressHairline = document.getElementById("progressHairline");
  const parallaxPlate = document.getElementById("parallaxPlate");

  const localBgm = document.getElementById("localBgm");
  const audioControl = document.getElementById("audioControl");
  const iconAudioOn = document.getElementById("iconAudioOn");
  const iconAudioOff = document.getElementById("iconAudioOff");

  const toast = document.getElementById("toast");
  const toastMessage = document.getElementById("toastMessage");

  const cdDays = document.getElementById("cdDays");
  const cdHours = document.getElementById("cdHours");
  const cdMins = document.getElementById("cdMins");
  const cdSecs = document.getElementById("cdSecs");

  const addToCalendarBtn = document.getElementById("addToCalendarBtn");

  const viewCardBtn = document.getElementById("viewCardBtn");
  const cardModal = document.getElementById("cardModal");
  const modalBackdrop = document.getElementById("modalBackdrop");
  const closeModalBtn = document.getElementById("closeModalBtn");
  const saveCardBtn = document.getElementById("saveCardBtn");
  const keepsakePassTilt = document.getElementById("keepsakePassTilt");
  const qrCodeContainer = document.getElementById("qrCodeContainer");

  const openLightboxFromVeranda = document.getElementById("openLightboxFromVeranda");
  const lightboxModal = document.getElementById("lightboxModal");
  const lightboxBackdrop = document.getElementById("lightboxBackdrop");
  const closeLightboxBtn = document.getElementById("closeLightboxBtn");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxCaption = document.getElementById("lightboxCaption");
  const lightboxCounter = document.getElementById("lightboxCounter");
  const lightboxPrev = document.getElementById("lightboxPrev");
  const lightboxNext = document.getElementById("lightboxNext");

  function haptic(ms = 10) {
    if (typeof navigator.vibrate === "function") navigator.vibrate(ms);
  }

  // =========================================================
  // 1. 3-TIER BGM ENGINE (LOCAL MP3 -> MAHER ZAIN YT -> AMBIENT FALLBACK)
  // =========================================================
  let bgmMode = "none"; // "local" | "youtube" | "fallback"
  let hasLocalMp3 = false;
  let ytPlayer = null;
  let ytReady = false;
  let ytFailed = false;
  let wantPlayOnReady = false;
  let isPlaying = false;

  // Optional local MP3 override when EVENT.localMp3Url is configured
  if (EVENT.localMp3Url && localBgm) {
    localBgm.src = EVENT.localMp3Url;
    hasLocalMp3 = true;
  }

  // Load YouTube IFrame Player API early so player is warm when user taps
  const ytScript = document.createElement("script");
  ytScript.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(ytScript);

  let ytLoopInterval = null;

  function stopYtLoopGuard() {
    if (ytLoopInterval) {
      clearInterval(ytLoopInterval);
      ytLoopInterval = null;
    }
  }

  function startYtLoopGuard() {
    stopYtLoopGuard();
    ytLoopInterval = setInterval(() => {
      if (!ytPlayer || !isPlaying || bgmMode !== "youtube") return;
      if (typeof ytPlayer.getCurrentTime === "function") {
        const t = ytPlayer.getCurrentTime();
        if (t >= EVENT.ytEndSeconds) {
          ytPlayer.seekTo(EVENT.ytStartSeconds, true);
          ytPlayer.playVideo();
        }
      }
    }, 250);
  }

  window.onYouTubeIframeAPIReady = () => {
    if (typeof window.YT === "undefined" || !window.YT.Player) return;
    ytPlayer = new window.YT.Player("ytBgmMount", {
      height: "1",
      width: "1",
      videoId: EVENT.ytVideoId,
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        start: EVENT.ytStartSeconds,
        end: EVENT.ytEndSeconds,
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
      },
      events: {
        onReady: () => {
          ytReady = true;
          if (typeof ytPlayer.cueVideoById === "function") {
            ytPlayer.cueVideoById({
              videoId: EVENT.ytVideoId,
              startSeconds: EVENT.ytStartSeconds,
              endSeconds: EVENT.ytEndSeconds,
            });
          }
          if (wantPlayOnReady && !hasLocalMp3) {
            playYouTubeSync();
          }
        },
        onStateChange: (e) => {
          if (e.data === window.YT.PlayerState.PLAYING) {
            bgmMode = "youtube";
            isPlaying = true;
            updateMusicUI();
            startYtLoopGuard();
          } else if (e.data === window.YT.PlayerState.ENDED && ytPlayer) {
            stopYtLoopGuard();
            ytPlayer.seekTo(EVENT.ytStartSeconds, true);
            ytPlayer.playVideo();
          } else {
            stopYtLoopGuard();
          }
        },
        onError: () => {
          stopYtLoopGuard();
          ytFailed = true;
          if (wantPlayOnReady && bgmMode !== "local") {
            startFallbackAudio();
          }
        },
      },
    });
  };

  function playYouTubeSync() {
    if (!ytPlayer || !ytReady || ytFailed) return false;
    try {
      if (typeof ytPlayer.getCurrentTime === "function") {
        const t = ytPlayer.getCurrentTime();
        if (t < EVENT.ytStartSeconds || t >= EVENT.ytEndSeconds) {
          ytPlayer.seekTo(EVENT.ytStartSeconds, true);
        }
      }
      ytPlayer.unMute();
      ytPlayer.setVolume(72);
      ytPlayer.playVideo();
      bgmMode = "youtube";
      isPlaying = true;
      updateMusicUI();
      startYtLoopGuard();
      return true;
    } catch {
      return false;
    }
  }

  // Tier 3: Gentle Web Audio acoustic fallback (only if offline/YT embed blocked)
  let audioCtx = null;
  let fallbackTimer = null;
  let chordIdx = 0;
  const CHORDS = [
    [293.66, 369.99, 440.0, 587.33],
    [246.94, 369.99, 440.0, 554.37],
    [196.0, 293.66, 369.99, 440.0],
    [220.0, 329.63, 440.0, 554.37],
  ];

  function playFallbackNote(freq, delay) {
    if (!audioCtx || !isPlaying || bgmMode !== "fallback") return;
    const t = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.025, t + 0.2);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 3.5);
  }

  function loopFallback() {
    if (!isPlaying || bgmMode !== "fallback") return;
    CHORDS[chordIdx % CHORDS.length].forEach((f, i) => playFallbackNote(f, i * 0.44));
    chordIdx += 1;
    fallbackTimer = setTimeout(loopFallback, 3900);
  }

  function startFallbackAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      bgmMode = "fallback";
      isPlaying = true;
      updateMusicUI("Ambient Chime");
      clearTimeout(fallbackTimer);
      loopFallback();
    } catch {
      // Ignore
    }
  }

  function updateMusicUI() {
    audioControl.classList.toggle("is-playing", isPlaying);
    audioControl.setAttribute("aria-pressed", String(isPlaying));
    iconAudioOn.classList.toggle("hidden", !isPlaying);
    iconAudioOff.classList.toggle("hidden", isPlaying);
  }

  function startBgmFromGesture() {
    wantPlayOnReady = true;
    if (hasLocalMp3 && localBgm) {
      localBgm.volume = 0.72;
      const p = localBgm.play();
      bgmMode = "local";
      isPlaying = true;
      updateMusicUI("Maher Zain");
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (!playYouTubeSync() && ytFailed) startFallbackAudio();
        });
      }
      return;
    }

    if (ytReady && !ytFailed) {
      playYouTubeSync();
    } else if (ytFailed) {
      startFallbackAudio();
    } else {
      // Show active intent; YT onReady will trigger immediately once loaded,
      // and if YT doesn't load within 4s (e.g. offline), fallback smoothly engages.
      isPlaying = true;
      updateMusicUI("Loading...");
      setTimeout(() => {
        if (bgmMode === "none" && wantPlayOnReady) {
          startFallbackAudio();
        }
      }, 4000);
    }
  }

  audioControl.addEventListener("click", () => {
    haptic(8);
    if (isPlaying) {
      isPlaying = false;
      wantPlayOnReady = false;
      if (bgmMode === "local") localBgm.pause();
      if (bgmMode === "youtube" && ytPlayer) {
        stopYtLoopGuard();
        ytPlayer.pauseVideo();
      }
      if (bgmMode === "fallback") clearTimeout(fallbackTimer);
      updateMusicUI("Paused");
    } else {
      wantPlayOnReady = true;
      if (bgmMode === "local") {
        localBgm.play().catch(() => {});
        isPlaying = true;
        updateMusicUI("Maher Zain");
      } else if (bgmMode === "youtube" && ytPlayer) {
        playYouTubeSync();
      } else if (bgmMode === "fallback") {
        startFallbackAudio();
      } else {
        startBgmFromGesture();
      }
    }
  });

  // =========================================================
  // 2. DOUBLE-DOOR GATEFOLD REVEAL & SCROLL CHOREOGRAPHY
  // =========================================================
  function initScrollObservers() {
    const items = document.querySelectorAll(".reveal-item");
    if (!("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("is-visible"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -30px 0px" }
    );

    items.forEach((el) => observer.observe(el));
  }

  let rafPending = false;
  function onScrollFrame() {
    rafPending = false;
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    if (maxScroll > 0) {
      progressHairline.style.width = `${Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100))}%`;
    }

    // Subtle parallax on veranda architectural plate
    if (parallaxPlate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const rect = parallaxPlate.getBoundingClientRect();
      const vh = window.innerHeight;
      if (rect.top < vh && rect.bottom > 0) {
        const progress = (vh - rect.top) / (vh + rect.height); // 0..1
        const offset = (progress - 0.5) * -22; // -11px..+11px
        const img = parallaxPlate.querySelector("img");
        if (img) img.style.transform = `scale(1.06) translateY(${offset.toFixed(1)}px)`;
      }
    }
  }

  window.addEventListener(
    "scroll",
    () => {
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(onScrollFrame);
      }
    },
    { passive: true }
  );

  enterHamdBtn.addEventListener("click", () => {
    haptic(14);
    startBgmFromGesture();

    // Reveal twilight cover behind doors while doors slide apart
    monograph.classList.remove("hidden");
    document.body.classList.remove("is-locked");
    gatefold.classList.add("is-opening");

    requestAnimationFrame(() => {
      coverHero.classList.add("is-settled");
      initScrollObservers();
    });

    setTimeout(() => {
      gatefold.classList.add("hidden");
      audioControl.classList.remove("hidden");
    }, 1150);
  });

  // =========================================================
  // 3. LIVE COUNTDOWN
  // =========================================================
  const targetMs = new Date(EVENT.dateISO).getTime();

  function updateCountdown() {
    const diff = targetMs - Date.now();
    if (diff <= 0) {
      cdDays.textContent = "00";
      cdHours.textContent = "00";
      cdMins.textContent = "00";
      cdSecs.textContent = "00";
      return;
    }
    cdDays.textContent = String(Math.floor(diff / 86400000)).padStart(2, "0");
    cdHours.textContent = String(Math.floor((diff / 3600000) % 24)).padStart(2, "0");
    cdMins.textContent = String(Math.floor((diff / 60000) % 60)).padStart(2, "0");
    cdSecs.textContent = String(Math.floor((diff / 1000) % 60)).padStart(2, "0");
  }

  updateCountdown();
  setInterval(updateCountdown, 1000);

  // =========================================================
  // 4. GOOGLE CALENDAR, .ICS & COPY INVITATION
  // =========================================================
  const calParams = new URLSearchParams({
    action: "TEMPLATE",
    text: `Housewarming Ceremony — ${EVENT.homeName}`,
    dates: `${EVENT.calendarStart}/${EVENT.calendarEnd}`,
    ctz: "Asia/Kolkata",
    details: `You are cordially invited to the housewarming ceremony of our dream home, ${EVENT.homeName}.\n\nHosted by: ${EVENT.hosts}\nLocation: ${EVENT.mapUrl}`,
    location: EVENT.mapUrl,
  });
  addToCalendarBtn.href = `https://calendar.google.com/calendar/render?${calParams.toString()}`;

  let toastTimer = null;
  function showToast(msg) {
    toastMessage.textContent = msg;
    toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
  }

  // =========================================================
  // 5. ARCHITECTURAL DARKROOM LIGHTBOX
  // =========================================================
  let currentPhotoIdx = 0;

  function renderLightbox(idx) {
    currentPhotoIdx = (idx + GALLERY.length) % GALLERY.length;
    const item = GALLERY[currentPhotoIdx];
    lightboxImg.src = item.src;
    lightboxImg.alt = item.alt;
    lightboxCaption.textContent = item.caption;
    lightboxCounter.textContent = `${currentPhotoIdx + 1} / ${GALLERY.length}`;
  }

  openLightboxFromVeranda.addEventListener("click", () => {
    haptic(8);
    renderLightbox(0);
    lightboxModal.classList.remove("hidden");
  });

  function closeLightbox() {
    lightboxModal.classList.add("hidden");
  }

  lightboxPrev.addEventListener("click", () => renderLightbox(currentPhotoIdx - 1));
  lightboxNext.addEventListener("click", () => renderLightbox(currentPhotoIdx + 1));
  closeLightboxBtn.addEventListener("click", closeLightbox);
  lightboxBackdrop.addEventListener("click", closeLightbox);

  // =========================================================
  // 6. DIGITAL KEEPSAKE PASS (3D TILT + QR CODE + PNG EXPORT)
  // =========================================================
  let qrGenerated = false;

  function ensureQRCode() {
    if (qrGenerated) return;
    if (typeof window.QRCode === "function") {
      qrCodeContainer.innerHTML = "";
      new window.QRCode(qrCodeContainer, {
        text: EVENT.mapUrl,
        width: 116,
        height: 116,
        colorDark: "#360813",
        colorLight: "#FFFFFF",
        correctLevel: window.QRCode.CorrectLevel.M,
      });
      qrGenerated = true;
    }
  }

  viewCardBtn.addEventListener("click", () => {
    haptic(10);
    ensureQRCode();
    cardModal.classList.remove("hidden");
  });

  function closeCardModal() {
    cardModal.classList.add("hidden");
    keepsakePassTilt.style.transform = "";
  }

  closeModalBtn.addEventListener("click", closeCardModal);
  modalBackdrop.addEventListener("click", closeCardModal);

  // Tactile 3D pointer tilt on the Keepsake Pass
  keepsakePassTilt.addEventListener("pointermove", (e) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = keepsakePassTilt.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    keepsakePassTilt.style.transform = `rotateY(${(x * 8).toFixed(2)}deg) rotateX(${(-y * 8).toFixed(2)}deg)`;
  });

  keepsakePassTilt.addEventListener("pointerleave", () => {
    keepsakePassTilt.style.transform = "";
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCardModal();
      closeLightbox();
    } else if (!lightboxModal.classList.contains("hidden")) {
      if (e.key === "ArrowLeft") renderLightbox(currentPhotoIdx - 1);
      if (e.key === "ArrowRight") renderLightbox(currentPhotoIdx + 1);
    }
  });

  saveCardBtn.addEventListener("click", async () => {
    haptic(12);
    ensureQRCode();
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1620;
      const ctx = canvas.getContext("2d");

      ctx.fillStyle = "#F7F1E6";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.strokeStyle = "#C9A456";
      ctx.lineWidth = 5;
      ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);
      ctx.lineWidth = 2;
      ctx.strokeRect(58, 58, canvas.width - 116, canvas.height - 116);

      ctx.fillStyle = "#360813";
      ctx.font = "44px Amiri, Georgia, serif";
      ctx.textAlign = "center";
      ctx.fillText("بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ", 540, 145);

      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = "assets/hamd-exterior.webp";
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
      });

      const photoX = 110;
      const photoY = 195;
      const photoW = 860;
      const photoH = 540;
      ctx.strokeStyle = "#C9A456";
      ctx.lineWidth = 4;
      ctx.strokeRect(photoX - 6, photoY - 6, photoW + 12, photoH + 12);
      ctx.drawImage(img, photoX, photoY, photoW, photoH);

      ctx.fillStyle = "#7A5818";
      ctx.font = "700 22px 'Plus Jakarta Sans', sans-serif";
      ctx.fillText("HOUSEWARMING CEREMONY", 540, 815);

      ctx.fillStyle = "#360813";
      ctx.font = "600 84px 'Cormorant Garamond', Georgia, serif";
      ctx.fillText("Evora Royale", 540, 922);

      ctx.fillStyle = "#211014";
      ctx.font = "600 38px 'Cormorant Garamond', Georgia, serif";
      ctx.fillText("Shahdadh & Shaheena", 540, 998);

      ctx.strokeStyle = "#C9A456";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(470, 1048);
      ctx.lineTo(610, 1048);
      ctx.stroke();

      ctx.fillStyle = "#360813";
      ctx.font = "700 26px 'Plus Jakarta Sans', sans-serif";
      ctx.fillText("THURSDAY, 24 DECEMBER 2026 · 11:00 AM – 2:00 PM", 540, 1118);

      const qrCanvas = qrCodeContainer.querySelector("canvas");
      const qrImg = qrCodeContainer.querySelector("img");
      const qrSize = 230;
      const qrX = (1080 - qrSize) / 2;
      const qrY = 1205;

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 74);
      ctx.strokeStyle = "#C9A456";
      ctx.lineWidth = 2;
      ctx.strokeRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 74);

      if (qrCanvas) {
        ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);
      } else if (qrImg) {
        ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
      }

      ctx.fillStyle = "#5C4247";
      ctx.font = "700 18px 'Plus Jakarta Sans', sans-serif";
      ctx.fillText("SCAN FOR LOCATION", 540, qrY + qrSize + 34);

      const link = document.createElement("a");
      link.download = "Evora-Royale-Housewarming-Invitation.png";
      link.href = canvas.toDataURL("image/png");
      link.click();
      showToast("Invitation card image saved");
    } catch {
      showToast("Could not export card");
    }
  });
})();
