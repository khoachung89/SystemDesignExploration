import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ch02 · Ước lượng nhanh",
  description: "Bàn làm việc ước lượng QPS, lưu trữ, băng thông và đo độ trễ thực tế",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <header className="top">
          <strong>Chương 2 · Ước lượng nhanh</strong>
          <nav>
            <Link href="/">Ước lượng</Link>
            <Link href="/benchmark">Đo thực tế</Link>
            <Link href="/cheatsheet">Bảng tra</Link>
          </nav>
        </header>
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
