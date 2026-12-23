# DaBus Sync — Merchant Center Custom Application

Merchant Center Custom Application giúp quản trị viên cấu hình kết nối Magento/DaBus, thiết lập lịch đồng bộ tự động, chạy sync thủ công và xem log lỗi theo từng SKU trên nhiều project commercetools.

## Chạy local

```bash
cd mc-dabus-sync
npm install
npm start
```

## Build production & Deploy lên Vercel

```bash
cd mc-dabus-sync
npm run typecheck
npm run lint
npm test
npm run build

# Deploy lên Vercel (cần đăng nhập Vercel trước: npx vercel login)
npx vercel --prod
```

## Đăng ký trong Merchant Center

1. Vào **Merchant Center -> Settings -> Custom Applications -> Add Custom Application**.
2. Điền **Application URL** là domain Vercel vừa deploy (và cập nhật `APP_URL` + `MC_APPLICATION_ID` vào `mc-dabus-sync/.env` hoặc biến môi trường trên Vercel rồi redeploy `npm run build`).
3. **Entry point URI path**: `dabus-sync`.
4. Cấp các OAuth scopes trong `custom-application-config.mjs` (`view_products`, `manage_products`, `view_categories`, `manage_categories`, `view_types`, `manage_types`, `view_key_value_documents`, `manage_key_value_documents`).
5. Mở **Schedule & Settings** trong app để trỏ **Backend Server URL** tới `dabus-server` (chọn **MC Proxy** cho HTTPS production hoặc **Direct Browser Fetch** cho `http://127.0.0.1:4000` local).
