const M3U_URL = "http://iptvpro.ddns.net/tv_channels.m3u";
let CHANNEL_NAME_MAP = {};
let XMLTV_URL = null;
let CURRENT_TVG_ID = null;
let SCHEDULE_DATA = [];

let TIME_OFFSET = 0;
let LAST_TIME_SYNC = null;

function copyPlaylistURL() {
  navigator.clipboard.writeText(M3U_URL).then(() => {
    alert("Playlist URL copied to clipboard!");
  }).catch(() => {
    alert("Failed to copy URL.");
  });
}

function getAccurateTime() {
  return new Date(Date.now() + TIME_OFFSET);
}

function updateClock() {
  const clockEl = document.getElementById('schedule-clock');
  if (!clockEl) return;
  const now = getAccurateTime();
  clockEl.textContent = now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
}

function formatTimeRemaining(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) {
    return `${minutes} min left`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m left`;
}

async function syncTime() {
  try {
    const before = Date.now();
    const response = await fetch('https://worldtimeapi.org');
    const after = Date.now();

    if (!response.ok) throw new Error('Time sync failed');

    const data = await response.json();
    const serverTime = new Date(data.utc_datetime).getTime();
    const latency = (after - before) / 2;
    const adjustedServerTime = serverTime + latency;

    TIME_OFFSET = adjustedServerTime - after;
    LAST_TIME_SYNC = Date.now();

    updateClock();
    if (SCHEDULE_DATA.length > 0) {
      renderSchedule();
    }
  } catch (error) {
    console.warn('Time sync failed, using local time:', error);
    TIME_OFFSET = 0;
  }
}

function showError(errorCode, invalidId = null) {
  $("#loading-container").remove();
  $("#my-video").hide();
  $("#schedule-section").hide();

  $("#invalid-id-text").hide();
  $("#invalid-channel-name").hide();
  $("#error-main-text").hide();
  $(".error-actions").hide();
  $(".error-actions-generic").hide();

  if (errorCode === "invalid_id" && invalidId) {
    $("#invalid-channel-name").text(invalidId);
    $("#invalid-id-text").show();
    $("#invalid-channel-name").show();
    $("#error-code-text").text(`Error Code: err_invalid_tvg_id`);
    $(".error-actions").css('display', 'flex');
  } else {
    $("#error-main-text").show();
    $("#error-main-text").html("An unexpected error has occurred. Please try refreshing the page. If the issue persists, please contact us.");
    $("#error-code-text").text("Error Code: err_code_" + (errorCode || "unknown"));
  }

  $("#error-message").show();
}

async function buildChannelMap() {
  try {
    const response = await fetch(M3U_URL);
    if (!response.ok) throw new Error("Failed to fetch M3U file");
    const data = await response.text();
    const lines = data.split(/\r?\n/);

    let currentTvgId = null;
    let currentName = null;

    for (let i = 0; i < lines.length; i++) {
      if (i === 0 && lines[i].startsWith("#EXTM3U")) {
        const epgUrlMatch = lines[i].match(/(?:url-tvg|x-tvg-url)="([^"]+)"/i);
        if (epgUrlMatch && epgUrlMatch[1]) {
          XMLTV_URL = epgUrlMatch[1];
        }
      }

      if (lines[i].startsWith("#EXTINF")) {
        const idMatch = lines[i].match(/tvg-id="([^"]+)"/i);
        currentTvgId = idMatch ? idMatch[1] : null;

        const nameMatch = lines[i].match(/,([^,]+)$/);
        currentName = nameMatch ? nameMatch[1].trim() : "Unknown Channel";
      } else if (lines[i].startsWith("http") && currentTvgId) {
        const streamURL = lines[i].trim();
        CHANNEL_NAME_MAP[currentTvgId] = {
          name: currentName,
          url: streamURL
        };
        currentTvgId = null;
        currentName = null;
      }
    }
  } catch (error) {
    console.error("Error building channel map:", error);
  }
}

function getStreamURL(tvgId, callback) {
  const channelInfo = CHANNEL_NAME_MAP[tvgId];
  if (channelInfo && channelInfo.url) {
    callback(channelInfo.url);
  } else {
    showError("not_found");
  }
}

async function getUserTimezone() {
  try {
    const res = await fetch("https://ipapi.co");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    throw new Error("err_timezone");
  }
}

const parseXmlTvDateFix = (dateStr) => {
  const cleanDigits = dateStr.substring(0, 14);
  if (cleanDigits.length !== 14) return new Date(NaN);

  const year = cleanDigits.substring(0, 4);
  const month = cleanDigits.substring(4, 6);
  const day = cleanDigits.substring(6, 8);
  const hour = cleanDigits.substring(8, 10);
  const minute = cleanDigits.substring(10, 12);
  const second = cleanDigits.substring(12, 14);

  const isoString = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
  return new Date(isoString);
};

function renderSchedule() {
  const scheduleList = document.getElementById("schedule-list");
  if (!scheduleList || SCHEDULE_DATA.length === 0) return;

  scheduleList.innerHTML = "";
  const groupedByDay = {};
  const now = getAccurateTime();
  const threeDaysAhead = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

  let timezone = "UTC";
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (e) {}

  let currentProgram = null;
  let nextProgram = null;

  for (let i = 0; i < SCHEDULE_DATA.length; i++) {
    const item = SCHEDULE_DATA[i];
    if (item.startUTC <= now && item.stopUTC > now) {
      currentProgram = item;
      if (i + 1 < SCHEDULE_DATA.length) {
        nextProgram = SCHEDULE_DATA[i + 1];
      }
      break;
    }
  }

  SCHEDULE_DATA.forEach(item => {
    if (item.stopUTC < now) return;
    if (item.startUTC > threeDaysAhead) return;

    const localDate = new Intl.DateTimeFormat([], {
      timeZone: timezone,
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }).format(item.startUTC);

    if (!groupedByDay[localDate]) {
      groupedByDay[localDate] = [];
    }

    groupedByDay[localDate].push(item);
  });

  if (Object.keys(groupedByDay).length === 0) {
    scheduleList.innerHTML = `<p>No current or upcoming programs were found. The EPG data may be stale or incomplete.</p>`;
    return;
  }

  Object.entries(groupedByDay).sort(([dateA], [dateB]) => new Date(dateA) - new Date(dateB)).forEach(([dayLabel, programs]) => {
    const dayHeader = document.createElement("div");
    dayHeader.className = "schedule-entry";
    dayHeader.innerHTML = `<h3 style="margin:0; color:#00ffff;">${dayLabel}</h3>`;
    scheduleList.appendChild(dayHeader);

    programs.sort((a, b) => a.startUTC - b.startUTC).forEach(item => {
      const localStart = new Intl.DateTimeFormat([], {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: timezone
      }).format(item.startUTC);

      const localEnd = new Intl.DateTimeFormat([], {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: timezone
      }).format(item.stopUTC);

      const episode = item.subtitle ? ` — ${item.subtitle}` : "";
      const isCurrent = item === currentProgram;
      const isNext = item === nextProgram;

      let timeLabel = '';
      let timeRemainingText = '';

      if (isCurrent) {
        timeLabel = `On now (${localStart} - ${localEnd})`;
        const timeLeft = item.stopUTC - now;
        timeRemainingText = `<span class="time-remaining">${formatTimeRemaining(timeLeft)}</span>`;
      } else if (isNext) {
        timeLabel = `Next up (${localStart} - ${localEnd})`;
      } else {
        timeLabel = `${localStart} - ${localEnd}`;
      }

      const entry = document.createElement("div");
      entry.className = isCurrent ? "schedule-entry current-program" : "schedule-entry";
      entry.innerHTML = `
        <strong>${timeLabel}</strong>${timeRemainingText}
        <div style="margin-top: 0.25rem;">${item.title}${episode}</div>
        <small>${item.desc}</small>
      `;
      scheduleList.appendChild(entry);
    });
  });
}

async function fetchGzippedXML(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const isGzip = url.endsWith('.gz') ||
    (res.headers.get('content-encoding') || '').includes('gzip') ||
    (res.headers.get('content-type') || '').includes('gzip');

  if (isGzip && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const decompressed = res.body.pipeThrough(ds);
    const reader = decompressed.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const blob = new Blob(chunks);
    return await blob.text();
  } else {
    return await res.text();
  }
}

// Replace everything from "async function loadXMLTVSchedule" to the end of your script with this.

async function loadXMLTVSchedule(tvgId, silent = false) {
  const scheduleList = document.getElementById("schedule-list");
  const show = (html) => {
    if (!silent && scheduleList) scheduleList.innerHTML = html;
  };

  show("<p>Loading EPG schedule...</p>");

  if (!XMLTV_URL) {
    show("<p>Cannot load schedule. XMLTV URL not found in M3U header (url-tvg or x-tvg-url).</p>");
    return;
  }

  let xmlDoc;
  try {
    const xmlText = await fetchGzippedXML(XMLTV_URL);
    const safeXmlText = xmlText.replace(/&(?!(?:apos|quot|[gl]t|amp|#\d+|#x[\da-f]+);)/gi, "&amp;");
    xmlDoc = new DOMParser().parseFromString(safeXmlText, "text/xml");
    if (xmlDoc.querySelector("parsererror")) throw new Error("Invalid XML");
  } catch (err) {
    console.error("Failed during XML fetch or parsing:", err);
    show(`<p>Unable to load or parse the XMLTV data.<br><strong>Error:</strong> err_xml_fetch</p>`);
    return;
  }

  try {
    const id = CSS.escape(tvgId);
    if (!xmlDoc.querySelector(`channel[id="${id}"]`)) {
      show("<p>This channel was not found in the XMLTV file.</p>");
      return;
    }

    const programElements = xmlDoc.querySelectorAll(`programme[channel="${id}"]`);
    if (programElements.length === 0) {
      show("<p>No program entries found for this channel in the EPG file.</p>");
      return;
    }

    SCHEDULE_DATA.length = 0;
    const now = getAccurateTime();
    const threeDaysAhead = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

    programElements.forEach(program => {
      const startUTC = parseXmlTvDateFix(program.getAttribute("start") || "");
      const stopUTC = parseXmlTvDateFix(program.getAttribute("stop") || "");
      if (isNaN(startUTC) || isNaN(stopUTC)) return;
      if (stopUTC < now || startUTC > threeDaysAhead) return;

      SCHEDULE_DATA.push({
        startUTC,
        stopUTC,
        title: program.querySelector("title")?.textContent || "Untitled Program",
        subtitle: program.querySelector("sub-title")?.textContent,
        desc: program.querySelector("desc")?.textContent || "No description available."
      });
    });

    SCHEDULE_DATA.sort((a, b) => a.startUTC - b.startUTC);
    renderSchedule();
  } catch (err) {
    console.error("Failed during XML processing/rendering:", err);
    show("<p>Unable to process the XMLTV data.<br><strong>Error Code:</strong> err_processing_xml_data</p>");
  }
}

function showLoading() {
  $("#loading-container").remove();
  $("#my-video").hide().before(
    '<div id="loading-container" style="width:100%;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;background:#000">' +
    '<img src="/loading.gif" alt="Loading" style="max-width:100%;max-height:100%">' +
    '</div>'
  );
}

$(document).ready(async function () {
  syncTime();
  setInterval(updateClock, 1000);
  updateClock();
  showLoading();
  await buildChannelMap();

  const tvgId = (new URLSearchParams(window.location.search).get("id") || "").trim();
  if (!tvgId) {
    showError("invalid_id", "(No ID specified)");
    return;
  }

  // An empty map means the playlist failed to load, not that the ID is wrong
  if (Object.keys(CHANNEL_NAME_MAP).length === 0) {
    showError("playlist_load");
    return;
  }

  const channelInfo = CHANNEL_NAME_MAP[tvgId];
  if (!channelInfo) {
    showError("invalid_id", tvgId);
    return;
  }

  CURRENT_TVG_ID = tvgId;
  const channelName = channelInfo.name;
  document.title = `Watch ${channelName} Free Online - Free Live TV`;
  $("main h2").text(`Now Streaming: ${channelName}`);
  $("#schedule-title").text(`${channelName} Schedule`);

  initializePlayer(channelInfo.url);
  loadXMLTVSchedule(tvgId);

  setInterval(renderSchedule, 60000);
  setInterval(() => loadXMLTVSchedule(CURRENT_TVG_ID, true), 30 * 60 * 1000);
  setInterval(syncTime, 10 * 60 * 1000);
});

// Needs hls.js on the page, before this script:
// <script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js"></script>
function initializePlayer(streamURL) {
  const video = document.createElement("video");
  video.controls = true;
  video.autoplay = true;
  video.playsInline = true;
  video.style.cssText = "width:100%;aspect-ratio:16/9;background:#000";
  $("#my-video").empty().append(video);

  let done = false;
  let recoveries = 0;
  const stallTimer = setTimeout(() => fail("stall_timeout"), 15000);

  function reveal() {
    if (done) return;
    done = true;
    clearTimeout(stallTimer);
    $("#loading-container").remove();
    $("#my-video").show();
    // iOS blocks autoplay with sound, so fall back to muted
    video.play().catch(() => {
      video.muted = true;
      video.play().catch(() => {});
    });
  }

  function fail(code, detail) {
    done = true;
    clearTimeout(stallTimer);
    console.error("Player error:", code, detail);
    video.pause();
    showError(code);
  }

  if (window.Hls && Hls.isSupported()) {
    // hls.js reads the bytes itself, so Content-Type doesn't matter
    video.disableRemotePlayback = true; // required for iPhone's ManagedMediaSource
    const hls = new Hls({ capLevelToPlayerSize: true });
    hls.on(Hls.Events.MANIFEST_PARSED, reveal);
    hls.on(Hls.Events.ERROR, (event, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoveries++ < 2) {
        hls.recoverMediaError();
        return;
      }
      hls.destroy();
      fail(data.details, data);
    });
    hls.loadSource(streamURL);
    hls.attachMedia(video);
  } else {
    // Older iOS: native player, which does depend on correct headers
    video.addEventListener("loadedmetadata", reveal);
    video.addEventListener("error", () => fail("native_playback", video.error));
    video.src = streamURL;
  }
}
