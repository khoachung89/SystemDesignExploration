import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ch.8 · Rút gọn URL",
  description: "Tạo link ngắn, xem chuyển hướng, cache và thống kê lượt bấm",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <header className="top">
          <strong>Chương 8 · Rút gọn URL</strong>
          <span className="muted">counter + base62 · băm có xử lý trùng · cache · 301/302 · đếm lượt bấm qua stream</span>
        </header>
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
