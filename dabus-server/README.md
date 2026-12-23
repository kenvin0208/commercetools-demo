# DaBus Local Server (Node.js)

Server Node.js local implement đặc tả DaBus API trong [swagger.yml](../swagger.yml) và kéo dữ liệu từ Magento local (`https://au.mit.test`) qua Magento 2 REST API.

## 1. Cấu hình Magento local (`au.mit.test`)

Mở file `.env` trong thư mục `dabus-server/` và điền thông tin kết nối Magento:

- **Cách 1 (khuyên dùng):** Tạo Integration trong Magento Admin (`System -> Extensions -> Integrations -> Add New Integration`), cấp quyền đọc `Catalog` + `Stores`, Activate để lấy Access Token rồi điền vào `MAGENTO_TOKEN`.
  - Nếu dùng Magento `>= 2.4.4`, vào `Stores -> Configuration -> Services -> OAuth -> Consumer Settings` bật **Allow OAuth Access Tokens to be used as standalone Bearer tokens = Yes**.
- **Cách 2:** Nếu không dùng Integration token, điền `MAGENTO_ADMIN_USERNAME` và `MAGENTO_ADMIN_PASSWORD` để server tự gọi `/rest/V1/integration/admin/token`.

## 2. Chạy server & kéo data từ Magento

```bash
cd dabus-server

# Chạy unit test (không cần Magento thật)
npm test

# Khởi động DaBus server tại http://127.0.0.1:4000
npm start
```

Kéo dữ liệu từ `au.mit.test` về DaBus:

```bash
# Cách A: Chạy CLI trực tiếp 1 lần
npm run ingest

# Cách B: Gọi API trigger từ ngoài (khi server đang chạy)
curl -X POST http://127.0.0.1:4000/admin/ingest/magento \
  -H "Content-Type: application/json" \
  -d '{"mode":"full"}'
```

## 3. Các endpoint chính cho app commercetools đọc về

Base URL mặc định: `http://127.0.0.1:4000/v1/mitre10/au`

- `GET /attributes`
- `GET /categories`
- `GET /products?delta[updatedFrom]=2026-12-01T00:00:00Z&delta[pageNumber]=1&delta[pageSize]=50`
- `GET /configurable-products`
- `GET /inventory-sources`
- `GET /inventory-source/items`
- `GET /health` (kiểm tra tổng số record và trạng thái sync)
- `GET / PUT /admin/sync/config` (cấu hình tự động kéo delta từ Magento theo phút: `{"enabled":true,"intervalMinutes":15}`)
