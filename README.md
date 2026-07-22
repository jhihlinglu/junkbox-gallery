# Junkbox Gallery

純前端（HTML + CSS + JavaScript，無框架、無 build step）的全螢幕媒體瀑布流畫廊。選一個本機資料夾，圖片/影片自動排版，可拖曳搬位、拉角縮放（鎖定長寬比），可收藏/釘選，排版與收藏狀態存在瀏覽器 localStorage。

## 執行需求

- **不能直接雙擊開 `index.html`**（`file://` 協定下 File System Access API 常被瀏覽器擋掉），要用本機靜態伺服器開。
- 瀏覽器：Chrome / Edge（或其他 Chromium 系）支援完整的資料夾選取功能。Firefox / Safari 不支援 `showDirectoryPicker`，會自動 fallback 成 `<input webkitdirectory>` 的資料夾選擇視窗，效果類似。
- Brave 預設關掉這個 API，需要到網址列打開 `brave://flags/#file-system-access-api` 手動啟用。

## 啟動方式

三個作業系統原理一樣：在專案資料夾內起一個靜態伺服器，然後用瀏覽器打開對應網址。以下任選一種，前提是該工具已安裝。

### 方法一：Python（Windows / macOS / Linux 都適用）

**macOS / Linux**
```bash
cd junkbox-gallery
python3 -m http.server 8080
```

**Windows**（PowerShell 或 cmd）
```powershell
cd junkbox-gallery
python -m http.server 8080
```
> Windows 上通常是 `python` 不是 `python3`；若沒裝 Python，去 [python.org](https://www.python.org/downloads/) 或 Microsoft Store 裝一份即可。

打開瀏覽器輸入：`http://localhost:8080`

### 方法二：Node.js（Windows / macOS / Linux 都適用）

需先裝 [Node.js](https://nodejs.org/)。

```bash
cd junkbox-gallery
npx serve -l 8080
```
打開瀏覽器輸入：`http://localhost:8080`

### 方法三：VS Code Live Server 套件

裝 VS Code 擴充套件 **Live Server**，在 `index.html` 上按右鍵選 **Open with Live Server**，會自動用瀏覽器開啟，三個平台操作一致。

## 使用方式

1. 按 Header 左上「選擇資料夾」，挑一個裝了圖片（jpg/png/webp/gif/avif）或影片（mp4/webm/mov）的資料夾。
2. 媒體會自動排成瀑布流，影片自動靜音循環播放。
3. 滑鼠拖曳項目本體可搬移位置，拖右下角可縮放（長寬比鎖死，只需要拉一個角）。
4. 右上角愛心可收藏；Header 的「♥」頁籤按下去只看收藏項目。
5. 排版、收藏、深色模式設定會存 localStorage，關掉分頁重開網址會記得；但媒體檔案本身（瀏覽器安全限制）每次都要重新選資料夾。

## 已知限制

- `URL.createObjectURL` 產生的預覽網址不會、也不該存進 localStorage（太大且跨 session 會失效），所以重新整理後版面/收藏都在，但要重選一次資料夾才看得到圖。
- 響應式排版採「每個斷點各自記一份排版」設計：手機和桌機的拖曳/縮放結果互不影響，各自持久化。
