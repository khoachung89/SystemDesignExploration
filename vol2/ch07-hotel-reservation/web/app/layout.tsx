import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chốn Nghỉ · đặt phòng",
  description: "Mẫu hệ thống đặt phòng khách sạn: giữ phòng, chống đặt trùng, chia shard, thanh toán",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <header className="top">
          <Link href="/" className="brand">Chốn Nghỉ</Link>
          <nav>
            <Link href="/">Tìm phòng</Link>
            <Link href="/bookings">Đặt phòng của tôi</Link>
            <Link href="/lab">Phòng thí nghiệm</Link>
          </nav>
        </header>
        <main className="page">{children}</main>
        <footer className="foot">Tập 2 · chương 7 · dữ liệu và khách sạn đều là giả</footer>
      </body>
    </html>
  );
}
