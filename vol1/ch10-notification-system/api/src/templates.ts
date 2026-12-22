// Templates: one per event, channel and language. Rendering happens when the
// notification is queued, so a retry sends exactly the same words.

export type Channel = "push" | "sms" | "email";
export type Category = "security" | "transactional" | "social" | "marketing";
export const CHANNELS: Channel[] = ["push", "sms", "email"];
export const CATEGORIES: Category[] = ["security", "transactional", "social", "marketing"];

interface Text { title: string; body: string }
interface EventDef {
  category: Category;
  channels: Channel[];
  vars: string[];
  text: Record<"vi" | "en", Partial<Record<Channel, Text>>>;
}

export const EVENTS: Record<string, EventDef> = {
  otp_login: {
    category: "security",
    channels: ["sms"],
    vars: ["code"],
    text: {
      vi: { sms: { title: "", body: "Mã đăng nhập của bạn là {{code}}. Mã hết hạn sau 5 phút, đừng gửi cho ai." } },
      en: { sms: { title: "", body: "Your sign-in code is {{code}}. It expires in 5 minutes; don't share it." } },
    },
  },
  order_shipped: {
    category: "transactional",
    channels: ["push", "email"],
    vars: ["order", "eta"],
    text: {
      vi: {
        push: { title: "Đơn {{order}} đang trên đường", body: "Dự kiến giao {{eta}}." },
        email: { title: "Đơn hàng {{order}} đã được gửi đi", body: "Chào {{name}},\n\nĐơn {{order}} đã rời kho và dự kiến tới tay bạn {{eta}}.\n\nCảm ơn bạn đã mua hàng." },
      },
      en: {
        push: { title: "Order {{order}} is on its way", body: "Expected {{eta}}." },
        email: { title: "Your order {{order}} has shipped", body: "Hi {{name}},\n\nOrder {{order}} has left the warehouse and should arrive {{eta}}.\n\nThanks for shopping with us." },
      },
    },
  },
  new_follower: {
    category: "social",
    channels: ["push"],
    vars: ["follower"],
    text: {
      vi: { push: { title: "Người theo dõi mới", body: "{{follower}} vừa theo dõi bạn." } },
      en: { push: { title: "New follower", body: "{{follower}} started following you." } },
    },
  },
  weekly_promo: {
    category: "marketing",
    channels: ["push", "sms", "email"],
    vars: ["discount"],
    text: {
      vi: {
        push: { title: "Giảm {{discount}} cuối tuần", body: "Chỉ trong hai ngày, mở app để xem." },
        sms: { title: "", body: "Giảm {{discount}} cuối tuần này. Nhắn TUCHOI để không nhận tin." },
        email: { title: "Ưu đãi {{discount}} dành cho {{name}}", body: "Chào {{name}},\n\nCuối tuần này mọi đơn được giảm {{discount}}.\n\nKhông muốn nhận thư này? Tắt trong phần cài đặt thông báo." },
      },
      en: {
        push: { title: "{{discount}} off this weekend", body: "Two days only. Open the app to see." },
        sms: { title: "", body: "{{discount}} off this weekend. Reply STOP to opt out." },
        email: { title: "{{discount}} off for you, {{name}}", body: "Hi {{name}},\n\nEverything is {{discount}} off this weekend.\n\nDon't want these? Turn them off in notification settings." },
      },
    },
  },
};

/** Replaces {{var}}; a missing variable is an error, not an empty string. */
export function render(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    if (!(k in vars)) throw new Error(`thiếu biến {{${k}}}`);
    return vars[k];
  });
}

export function renderFor(event: string, channel: Channel, locale: string, vars: Record<string, string>): Text {
  const def = EVENTS[event];
  if (!def) throw new Error(`không có sự kiện ${event}`);
  const lang = locale === "en" ? "en" : "vi";
  const t = def.text[lang][channel] ?? def.text.vi[channel];
  if (!t) throw new Error(`sự kiện ${event} không có mẫu cho kênh ${channel}`);
  return { title: render(t.title, vars), body: render(t.body, vars) };
}

/** SMS is billed per 160-character segment (70 when it has non-Latin-1 letters). */
export function smsSegments(text: string): number {
  // eslint-disable-next-line no-control-regex
  const gsm = /^[\x00-\x7F]*$/.test(text);
  const per = gsm ? 160 : 70;
  return Math.max(1, Math.ceil([...text].length / per));
}
