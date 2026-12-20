"use strict";
const config = window.WEATHER_CONFIG;
const el = id => document.getElementById(id);
const timeFormat = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const fmt = (value, digits = 1) => value == null ? "—" : Number(value).toFixed(digits);
const dateLabel = value => timeFormat.format(new Date(value));
let rows = [], busy = false;

function setStatus(text, state, detail) {
  el("status").textContent = text;
  el("status").dataset.state = state;
  el("detail").textContent = detail;
}
function weatherLabel(code) {
  if (code == null) return "天氣狀況未知";
  if (code === 0) return "晴朗";
  if (code <= 3) return ["", "大致晴朗", "局部多雲", "陰天"][code];
  if ([45, 48].includes(code)) return "霧";
  if (code >= 95) return "雷雨";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "降雪";
  if (code >= 51) return "降雨";
  return "天氣代碼 " + code;
}
function drawChart() {
  const canvas = el("chart"), empty = el("chart-empty");
  const points = rows.filter(r => Number.isFinite(r.temperature_c)).slice().reverse();
  const visible = points.length > 0;
  canvas.style.display = visible ? "block" : "none";
  empty.style.display = visible ? "none" : "block";
  if (!visible) return;
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = window.devicePixelRatio || 1;
  if (w < 1) return;
  canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const c = canvas.getContext("2d"); c.scale(ratio, ratio);
  const left = 50, right = w - 16, top = 18, bottom = h - 38;
  const values = points.map(r => r.temperature_c);
  const min = Math.floor(Math.min(...values) - 1), max = Math.ceil(Math.max(...values) + 1);
  const start = Date.parse(points[0].observed_at), end = Date.parse(points.at(-1).observed_at);
  const X = r => start === end ? (left + right) / 2 : left + (Date.parse(r.observed_at) - start) / (end - start) * (right - left);
  const Y = val => bottom - (val - min) / (max - min) * (bottom - top);
  c.font = "12px system-ui"; c.textAlign = "right"; c.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const v = min + (max-min)*i/4, y = Y(v);
    c.strokeStyle = "#e2e9ed"; c.beginPath(); c.moveTo(left,y); c.lineTo(right,y); c.stroke();
    c.fillStyle = "#647788"; c.fillText(v.toFixed(1)+"°",left-7,y);
  }
  c.strokeStyle="#188592"; c.lineWidth=2.4; c.beginPath();
  points.forEach((r,i) => {
    // Do not connect over gaps larger than 45 minutes.
    if (!i || Date.parse(r.observed_at)-Date.parse(points[i-1].observed_at)>45*60000) c.moveTo(X(r),Y(r.temperature_c));
    else c.lineTo(X(r),Y(r.temperature_c));
  }); c.stroke();
  c.fillStyle="#188592"; const dotRadius = points.length > 100 ? 1.3 : 3;
  points.forEach(r => { c.beginPath(); c.arc(X(r),Y(r.temperature_c),dotRadius,0,Math.PI*2); c.fill(); });
  c.fillStyle="#647788"; c.textBaseline="top";
  const labels = start === end ? [start] : w < 550 ? [start,end] : [start,(start+end)/2,end];
  labels.forEach((t,i) => {
    c.textAlign = labels.length === 1 ? "center" : i===0 ? "left" : i===labels.length-1 ? "right" : "center";
    const x = start===end ? (left+right)/2 : left+(t-start)/(end-start)*(right-left);
    c.fillText(dateLabel(t),x,bottom+10);
  });
}
function render() {
  const newest = rows[0];
  el("temperature").textContent = newest ? fmt(newest.temperature_c)+"°C" : "—";
  el("humidity").textContent = newest ? fmt(newest.humidity_pct,0)+"%" : "—";
  el("feels").textContent = newest ? fmt(newest.feels_like_c)+"°C" : "—";
  el("wind").textContent = newest && newest.wind_kmh != null ? fmt(newest.wind_kmh) : "—";
  el("rain").textContent = newest && newest.precipitation_mm != null ? fmt(newest.precipitation_mm)+" mm" : "—";
  el("weather").textContent = newest ? weatherLabel(newest.weather_code) : "尚無資料";
  el("rain-interval").textContent = newest?.source_interval_seconds ? "前 "+newest.source_interval_seconds/60+" 分鐘" : "來源資料時間區間";
  el("count").textContent = rows.length+" 筆";
  el("chart-caption").textContent = rows.length ? "模式氣溫 °C · 時間依來源時間（台北）" : "尚無資料";
  const tbody = el("history"); tbody.replaceChildren();
  for (const r of rows) {
    const tr = document.createElement("tr");
    for (const value of [dateLabel(r.observed_at),fmt(r.temperature_c),fmt(r.humidity_pct,0),fmt(r.wind_kmh),fmt(r.precipitation_mm)]) {
      const td = document.createElement("td"); td.textContent=value; tr.append(td);
    } tbody.append(tr);
  }
  drawChart();
}
async function refresh() {
  if (busy) return;
  if (!config || !config.supabaseUrl || !config.publishableKey || config.supabaseUrl.includes("YOUR_PROJECT") || config.publishableKey.includes("YOUR_PUBLISHABLE_KEY")) {
    setStatus("尚未設定","error","請依 README 設定 docs/config.js 中的 Supabase URL 與公開金鑰。"); render(); return;
  }
  // Require a modern publishable key; never send a server key from the browser.
  if (!config.publishableKey.startsWith("sb_publishable_")) {
    setStatus("金鑰設定錯誤","error","請使用 sb_publishable_ 開頭的公開金鑰，不可使用寫入金鑰。"); return;
  }
  busy = true; el("refresh").disabled=true; el("range").disabled=true;
  setStatus("查詢中","pending","正在查詢已儲存的氣象資料…");
  try {
    const hours = Number(el("range").value);
    const url = new URL(config.supabaseUrl.replace(/\/$/,"")+"/rest/v1/weather_observations");
    if (url.protocol !== "https:") throw Error("Supabase 必須使用 HTTPS");
    const query = {
      select:"observed_at,collected_at,temperature_c,humidity_pct,feels_like_c,wind_kmh,precipitation_mm,weather_code,source_interval_seconds",
      location_id:"eq."+config.locationId,source:"eq.open-meteo",observed_at:"gte."+new Date(Date.now()-hours*3600000).toISOString(),order:"observed_at.desc",limit:"500"
    };
    for (const [k,v] of Object.entries(query)) url.searchParams.set(k,v);
    const all = [];
    for(let offset=0;offset<5000;offset+=500) {
      url.searchParams.set("offset",String(offset));
      const resp = await fetch(url, {headers:{apikey:config.publishableKey},signal:AbortSignal.timeout(15000),cache:"no-store"});
      if (!resp.ok) throw Error("資料庫回應 HTTP "+resp.status);
      const batch = await resp.json();
      if (!Array.isArray(batch)) throw Error("資料格式錯誤");
      all.push(...batch);
      if (batch.length<500) break;
    }
    rows=all; render();
    if (!rows.length) setStatus("尚無資料","pending","此期間尚無資料。請確認 GitHub Actions 已成功寫入，或選擇較長時間範圍。");
    else {
      const latest=rows[0], stale=Date.now()-Date.parse(latest.observed_at)>45*60000;
      setStatus(stale?"資料可能過期":"資料庫已連線",stale?"pending":"ok",
        "最新來源時間："+dateLabel(latest.observed_at)+"（台北） · 資料入庫："+dateLabel(latest.collected_at)+(stale?" · 超過 45 分鐘未更新，請檢查 Actions。":""));
    }
  } catch (error) {
    setStatus("查詢失敗","error",error.message+"。"+(rows.length?"保留上次成功查詢的資料。":"請檢查 URL、金鑰、RLS 與網路。"));
  } finally {busy=false;el("refresh").disabled=false;el("range").disabled=false;}
}
el("location").textContent=config?.locationName || "氣象監測";
el("refresh").addEventListener("click",refresh);
el("range").addEventListener("change",refresh);
window.addEventListener("resize",drawChart);
render(); refresh(); setInterval(refresh, Math.max(30000,config?.refreshMs||60000));
