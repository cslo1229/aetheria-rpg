# 美術資源替換指南 (`public/assets/`)

本專案採用「資源鍵名隔離」設計：所有場景與實體僅引用 `src/assets/AssetManifest.ts` 中定義的 `TEXTURE_KEYS`。

目前執行時預設透過 `src/assets/ProceduralAssets.ts` 使用 Phaser Graphics 產生像素／幾何佔位圖形。日後若要替換為真實 Sprite Sheet、Tileset 或音效，只需依循以下步驟：

## 目錄規劃
- `sprites/`：角色、怪物、NPC、投射物、掉落物與武器圖檔（建議 32x32 或 48x48 PNG）
- `tilesets/`：安全區石磚、城牆、草地、遺跡地板與礦點貼圖（建議 40x40 網格）
- `ui/`：HUD 圖示、職業徽章、技能圖示與按鈕框
- `audio/`：背景音樂（BGM）與揮砍、施法、挖礦、打鐵音效（SFX）

## 替換方式
1. 將真實圖片放入對應目錄（例如 `public/assets/sprites/warrior.png`）。
2. 在 `src/assets/AssetManifest.ts` 的 `EXTERNAL_ASSET_OVERRIDES` 中填入該 `TEXTURE_KEYS` 對應的路徑。
3. `BootScene` 會自動載入已配置的外部檔案，未配置的鍵名仍自動保留程式化佔位圖作為安全回退（Fallback），無需改動任何遊戲邏輯程式。
