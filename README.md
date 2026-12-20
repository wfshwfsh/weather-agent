# Weather Agent — Serverless Scheduled Agent

GitHub Actions 每 10 分鐘**嘗試**取得 Open-Meteo 氣象模式資料，寫入 Supabase PostgreSQL。GitHub Pages 從 Supabase Data API 唯讀查詢。部署後，本機不用開機。

```mermaid
flowchart LR
  A[GitHub Actions Cron] --> B[Python Collector]
  W[Open-Meteo API] --> B
  B -->|INSERT| D[(Supabase PostgreSQL)]
  D -->|SELECT| P[GitHub Pages]
  P --> U[Browser]
```

## 1. 建立 Supabase

1. 登入 https://supabase.com/ ，建立 Project。
2. 在 SQL Editor 執行 `supabase/schema.sql`，建立資料表及唯讀 RLS policy。
3. 確認 Project 的 Data API 已啟用，公開 schema 包含 public。
4. 取得 Project URL、Publishable key（`sb_publishable_...`）、Secret key（`sb_secret_...`）。
5. **Secret key 只能儲存在 GitHub Actions Secrets，絕對不要 commit 到 GitHub 或放入前端。**

此設計允許任何訪客讀取氣象資料，不允許匿名或一般登入使用者寫入。不適合儲存機密資料或私人位置。若用 legacy service_role JWT，collector 亦支援，但前端僅接受新版 publishable key。

## 2. 上傳至 GitHub

建立一個新的 Repository（建議先用 Public 測試，若使用 Private 請確認 Actions 與 Pages 額度及可用性）。將解壓縮後 weather-agent **目錄內所有內容**放在 Repository 根目錄，務必包含隱藏目錄 `.github/`。

可透過 Git CLI 執行（先把 YOUR_USERNAME/YOUR_REPO 改正）：

```bash
cd weather-agent
git init
git add .
git commit -m "Initial weather agent"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git push -u origin main
```

## 3. 設定 GitHub Actions

進入 Repository → Settings → Secrets and variables → Actions：

| 類型 | Name | Value |
|---|---|---|
| Variables | SUPABASE_URL | https://YOUR_PROJECT.supabase.co |
| Secrets | SUPABASE_SECRET_KEY | sb_secret_... |

進入 Actions → Weather Agent → Run workflow（初次手動測試用）。若 Actions 尚未啟用，先啟用。待工作流程顯示成功，在 Supabase SQL Editor 執行：

```sql
select location_id, observed_at, collected_at, temperature_c
from public.weather_observations
order by observed_at desc
limit 10;
```

確認有資料後，**不需再次手動觸發**。預設分支上的排程會自動執行。

### 排程

```yaml
on:
  schedule:
    - cron: '3,13,23,33,43,53 * * * *'
  workflow_dispatch:
```

避開每小時整點。GitHub 排程可能延遲或漏跑；不保證精準 10 分鐘。最低排程間隔為 5 分鐘。公開 repo 若 60 天沒有活動，定期 workflow 可能被停用，需重新啟用。Private repo 10 分鐘一次約 4,320 次/月，請確認計費分鐘及方案限制。避免將此架構當作高可靠性即時監測系統。

## 4. 設定 GitHub Pages

編輯 `docs/config.js`：

```js
window.WEATHER_CONFIG = {
  supabaseUrl: "https://YOUR_PROJECT.supabase.co",
  publishableKey: "sb_publishable_...",
  locationId: "taipei",
  locationName: "台北市",
  refreshMs: 60000
};
```

將變更 commit/push。Repository → Settings → Pages → Build and deployment：
- Source: Deploy from a branch
- Branch: main，資料夾：/docs，Save

待 Pages 部署完成後，開啟 GitHub 提供的網址（通常為 https://YOUR_USERNAME.github.io/YOUR_REPO/）。

網站不觸發 collector，而是每 60 秒讀 Supabase。切換 24 小時、3 天、7 天可檢視趨勢，亦可手動重新查詢。尚未配置或無資料時會明確顯示狀態。

## 5. 修改位置、頻率

- 修改 `config.json` 的 location_id、location_name、latitude、longitude。
- 一併將 `docs/config.js` 的 locationId 與 locationName 改為對應值。
- 修改 `.github/workflows/weather.yml` 的 cron 即可改變排程。
- `observed_at` 是 Open-Meteo 回傳的 UTC 模式時間，`collected_at` 是首次成功入庫的時間。相同位置、來源、來源時間的資料只保留一筆；來源時間可能以 15 分鐘區間更新，所以不一定每次執行都新增資料。換地點請換 location_id。
- 降水量為來源時間區間內的累積量，不是每日總降雨。
- 面板時間以 Asia/Taipei 顯示。

## 6. 本機開發（不需永久開著）

Python 3.12，無第三方套件。

```bash
python -m unittest discover -s tests -v
python -m agent.fetch_weather --dry-run
```

dry-run 會連真實天氣 API，但不寫資料庫。若要本機測試寫入，在 shell 安全地設定 SUPABASE_URL 和 SUPABASE_SECRET_KEY 後執行 `python -m agent.fetch_weather`。不要將金鑰貼入程式或 commit。

前端預覽：
```bash
python -m http.server 8000 --directory docs
```
再瀏覽 http://localhost:8000/ 。

## 7. 錯誤排查

| 現象 | 檢查 |
|---|---|
| Actions 失敗，HTTP 401/403 | URL、Secret、SQL schema、Data API、角色權限 |
| Actions 成功但筆數沒變 | 來源時間可能相同，資料庫會去重 |
| 沒有定期執行 | 預設分支是否有 workflow、Actions 是否啟用、60 天未活動限制、排程延遲 |
| 網頁 401/403 | Publishable key、RLS、SELECT 權限 |
| 網頁無資料 | locationId 是否一致、時間範圍、首次 workflow 是否成功 |
| 網頁 404 | Pages 是否部署至 main /docs |
| 資料超過 45 分鐘未更新 | Actions 執行紀錄、外部 API、專案狀態 |

## 8. 費用及限制

GitHub Actions、GitHub Pages、Supabase 以及 Open-Meteo 均受各自方案及使用條款限制。請在部署前確認目前額度、Supabase 免費專案暫停政策及 Open-Meteo 商用授權條款。本範例不保證免費或不中斷。來源為氣象模式資料，並非氣象站實測。暫時網路錯誤會重試；不含歷史補抓，因此排程漏跑時可能出現缺口。

參考文件：
- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule
- https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site
- https://supabase.com/docs/guides/getting-started/api-keys
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://open-meteo.com/en/docs
